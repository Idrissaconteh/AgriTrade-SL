import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { salesSummary } from '@/server/services/vendorSales';

// Produce sold per day for the dashboard chart. ?days=7 (default) or 30.
export const GET = handle(async (req) => json(await salesSummary(await getAuthUser(req), new URL(req.url).searchParams.get('days') ?? 7)));
