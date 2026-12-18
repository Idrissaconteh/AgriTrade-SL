import { getOptionalAuthUser } from '@/server/auth/guards';
import { errorResponse, handle, json } from '@/server/lib/http';
import { feedQuery, getFeed, paramsFromSearch } from '@/server/services/feed';

// The app only sends choices. Every filter is checked here and applied in the database query.
export const GET = handle(async (req) => {
  const user = await getOptionalAuthUser(req); // null = a guest, who may browse
  const parsed = feedQuery.safeParse(paramsFromSearch(new URL(req.url).searchParams));
  if (!parsed.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const name = issue.code === 'unrecognized_keys' ? issue.keys.join(',') : issue.path.join('.') || '_';
      (fields[name] ??= []).push(issue.code === 'unrecognized_keys' ? 'not a known filter' : issue.message);
    }
    return errorResponse('INVALID_FILTER', 400, 'Some filters are not valid.', fields);
  }
  return json(await getFeed(user, parsed.data));
});
