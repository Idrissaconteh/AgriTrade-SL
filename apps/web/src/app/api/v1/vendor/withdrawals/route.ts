import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { listWithdrawals, requestWithdrawal } from '@/server/services/withdrawals';

export const GET = handle(async (req) => json({ items: await listWithdrawals(await getAuthUser(req)) }));

// Cash out to mobile money. Send an Idempotency-Key header so a retry never pays twice.
export const POST = handle(async (req) =>
  json({ withdrawal: await requestWithdrawal(await getAuthUser(req), await readJson(req), req.headers.get('idempotency-key')) }, { status: 201 }));
