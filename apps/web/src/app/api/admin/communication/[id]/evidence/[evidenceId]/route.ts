import { getAdminUser } from '@/server/auth/guards';
import { handle } from '@/server/lib/http';
import { readCommunicationEvidence } from '@/server/services/communication';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string; evidenceId: string }> }) => {
  const user = await getAdminUser(req, { permission: 'vendors.review' });
  const { id, evidenceId } = await ctx.params;
  return readCommunicationEvidence(user, id, evidenceId);
});
