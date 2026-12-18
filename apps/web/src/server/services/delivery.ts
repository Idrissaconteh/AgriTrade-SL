// server/services/delivery.ts
// Delivery (the vendor delivers and sets the price).
//  * A vendor turns pickup ("in person") and delivery on or off for the store. Pickup is on by default, delivery is off.
//  * A vendor sets ONE flat delivery fee for the store (SLE minor units; 0 means free delivery). Delivery cannot be turned
//    on until the fee is set (the database refuses it too). Admins do not set delivery fees.
//  * The fee is fixed on the order at checkout. It is paid with the produce in ONE payment, goes to the vendor in full,
//    and is NOT part of the base for the platform fee (see lib/fees.ts and the checkout in orders.ts). A later change of the
//    fee never changes an order already placed; the buyer is warned if it changed since they looked (DELIVERY_FEE_CHANGED).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { locations, profiles, stores } from '@/server/db/schema';
import { Conflict, Forbidden, Invalid, NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';

const MAX_FEE_MINOR = 1_000_000_000;

async function assertDistrict(conn: DbOrTx, id: string) {
  const [d] = await conn.select({ id: locations.id }).from(locations).where(and(eq(locations.id, id), eq(locations.type, 'district')));
  if (!d) throw Invalid('Choose a district from the list.');
}

/* ---------- what the buyer sees before paying ---------- */
export const quoteInput = z.object({ storeId: idSchema, districtId: idSchema.optional() }).strict();

/** What the store offers and what delivery costs. The fee is the store's own, so it does not depend on the buyer's district. */
export async function quote(user: AuthUser, raw: unknown) {
  const input = quoteInput.parse(raw);
  const [s] = await db.select({ id: stores.id, districtId: stores.districtId, pickup: stores.offersPickup, delivery: stores.offersDelivery, fee: stores.deliveryFeeMinor })
    .from(stores).where(eq(stores.id, input.storeId));
  if (!s) throw NotFound('Store not found.');
  const deliveryFeeMinor = s.delivery ? s.fee : null;
  let to = input.districtId ?? null;
  if (!to) {
    const [p] = await db.select({ d: profiles.districtId }).from(profiles).where(and(eq(profiles.userId, user.id), eq(profiles.role, 'buyer')));
    to = p?.d ?? null;
  }
  if (!to) return { offersPickup: s.pickup, offersDelivery: s.delivery, districtId: null, deliveryFeeMinor, sameDistrict: null };
  await assertDistrict(db, to);
  return { offersPickup: s.pickup, offersDelivery: s.delivery, districtId: to, deliveryFeeMinor, sameDistrict: s.districtId === to };
}

/* ---------- the vendor's switches and fee ---------- */
export const fulfilmentInput = z.object({
  offersPickup: z.boolean().optional(),
  offersDelivery: z.boolean().optional(),
  deliveryFeeMinor: z.number().int().min(0).max(MAX_FEE_MINOR).optional(),   // the flat fee; 0 = free delivery
}).strict().refine((v) => v.offersPickup !== undefined || v.offersDelivery !== undefined || v.deliveryFeeMinor !== undefined, { message: 'Nothing to change' });

async function ownStore(user: AuthUser, conn: DbOrTx = db) {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors have a store.');
  const [s] = await conn.select({ id: stores.id, pickup: stores.offersPickup, delivery: stores.offersDelivery, fee: stores.deliveryFeeMinor }).from(stores)
    .innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(and(eq(profiles.userId, user.id), eq(profiles.role, 'vendor')));
  if (!s) throw NotFound('You have no store yet.');
  return s;
}

export async function getFulfilment(user: AuthUser) {
  const s = await ownStore(user);
  return { offersPickup: s.pickup, offersDelivery: s.delivery, deliveryFeeMinor: s.fee };
}

/** A store must offer at least one way to receive the produce, and delivery needs a fee (which may be 0). */
export async function setFulfilment(user: AuthUser, raw: unknown) {
  const input = fulfilmentInput.parse(raw);
  const s = await ownStore(user);
  const pickup = input.offersPickup ?? s.pickup;
  const delivery = input.offersDelivery ?? s.delivery;
  const fee = input.deliveryFeeMinor ?? s.fee;
  if (!pickup && !delivery) throw Conflict('NO_FULFILMENT', 'Keep at least one way for buyers to get their produce: pickup or delivery.');
  if (delivery && fee === null) throw Conflict('DELIVERY_FEE_REQUIRED', 'Set your delivery fee before you turn delivery on. Use 0 for free delivery.');
  await db.update(stores).set({ offersPickup: pickup, offersDelivery: delivery, deliveryFeeMinor: fee, updatedAt: now() }).where(eq(stores.id, s.id));
  return { offersPickup: pickup, offersDelivery: delivery, deliveryFeeMinor: fee };
}
