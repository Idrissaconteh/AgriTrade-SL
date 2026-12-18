import { sql } from 'drizzle-orm';
import { db } from '@/server/db';

export async function GET() {
  try {
    await db.execute(sql`SELECT 1`);
    return Response.json({ ok: true, db: true });
  } catch {
    return Response.json({ ok: true, db: false }, { status: 503 });
  }
}
