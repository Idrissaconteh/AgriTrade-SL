import { getAdminUser } from '@/server/auth/guards';
import { handle } from '@/server/lib/http';
import { AppError } from '@/server/lib/errors';
import { z } from 'zod';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'vendors.review' });
  const params = new URL(req.url).searchParams;
  const latitude = z.coerce.number().min(-90).max(90).parse(params.get('lat'));
  const longitude = z.coerce.number().min(-180).max(180).parse(params.get('lon'));
  const apiKey = process.env.GEOAPIFY_API_KEY?.trim();
  if (!apiKey) throw new AppError('MAP_NOT_CONFIGURED', 503, 'Geoapify is not configured on the web server. Add GEOAPIFY_API_KEY and restart the server.');
  const url = new URL('https://maps.geoapify.com/v1/staticmap');
  url.search = new URLSearchParams({
    style: process.env.GEOAPIFY_MAP_STYLE?.trim() || 'osm-bright', width: '900', height: '520', format: 'png',
    center: `lonlat:${longitude},${latitude}`, zoom: '14',
    marker: `lonlat:${longitude},${latitude};type:material;color:#146b4a;size:48`, apiKey,
  }).toString();
  let response: Response;
  try { response = await fetch(url, { signal: AbortSignal.timeout(10000), cache: 'no-store' }); }
  catch { throw new AppError('MAP_UNAVAILABLE', 503, 'Geoapify could not be reached. Try again shortly.'); }
  if (!response.ok) {
    console.error('Geoapify static map rejected request', { status: response.status });
    if (response.status === 401 || response.status === 403) throw new AppError('MAP_INVALID_KEY', 503, 'The Geoapify API key was rejected. Check GEOAPIFY_API_KEY.');
    throw new AppError('MAP_PROVIDER_ERROR', 503, 'Geoapify rejected the map request.');
  }
  return new Response(await response.arrayBuffer(), { headers: { 'content-type': response.headers.get('content-type') || 'image/png', 'cache-control': 'private, max-age=300' } });
});
