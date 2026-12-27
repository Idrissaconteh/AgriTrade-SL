import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { currentWeather } from '@/server/services/weather';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'vendors.review' });
  const params = new URL(req.url).searchParams;
  return json({ weather: await currentWeather(params.get('lat'), params.get('lon')) });
});
