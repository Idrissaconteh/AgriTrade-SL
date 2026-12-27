import { z } from 'zod';
import { AppError } from '@/server/lib/errors';

const weatherSchema = z.object({
  name: z.string().optional(),
  dt: z.number(),
  timezone: z.number().optional(),
  main: z.object({ temp: z.number(), feels_like: z.number(), humidity: z.number() }),
  weather: z.array(z.object({ main: z.string(), description: z.string(), icon: z.string() })).min(1),
  wind: z.object({ speed: z.number(), deg: z.number().optional() }).optional(),
});

export interface CurrentWeather {
  location: string | null;
  observedAt: string;
  temperatureC: number;
  feelsLikeC: number;
  humidity: number;
  condition: string;
  description: string;
  icon: string;
  windSpeedMs: number | null;
  windDirection: number | null;
  source: 'openweathermap';
}

export async function currentWeather(latitudeRaw: unknown, longitudeRaw: unknown): Promise<CurrentWeather> {
  const apiKey = process.env.OPENWEATHER_API_KEY?.trim();
  if (!apiKey) throw new AppError('WEATHER_NOT_CONFIGURED', 503, 'OpenWeather is not configured on the web server. Add OPENWEATHER_API_KEY and restart the server.');
  const latitude = z.coerce.number().min(-90).max(90).parse(latitudeRaw);
  const longitude = z.coerce.number().min(-180).max(180).parse(longitudeRaw);
  const url = new URL('https://api.openweathermap.org/data/2.5/weather');
  url.search = new URLSearchParams({ lat: String(latitude), lon: String(longitude), appid: apiKey, units: 'metric' }).toString();
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000), cache: 'no-store' });
  } catch (error) {
    console.error('OpenWeather request failed', error instanceof Error ? error.message : error);
    throw new AppError('WEATHER_UNAVAILABLE', 503, 'OpenWeather could not be reached. Try again shortly.');
  }
  if (!response.ok) {
    console.error('OpenWeather rejected request', { status: response.status });
    if (response.status === 401) throw new AppError('WEATHER_INVALID_KEY', 503, 'The OpenWeather API key was rejected. Check OPENWEATHER_API_KEY.');
    if (response.status === 429) throw new AppError('WEATHER_RATE_LIMITED', 503, 'OpenWeather rate limit reached. Try again later.');
    throw new AppError('WEATHER_PROVIDER_ERROR', 503, 'OpenWeather rejected the weather request.');
  }
  const parsed = weatherSchema.safeParse(await response.json());
  if (!parsed.success) throw new AppError('WEATHER_BAD_RESPONSE', 502, 'OpenWeather returned an unexpected response.');
  const item = parsed.data.weather[0];
  return {
    location: parsed.data.name ?? null, observedAt: new Date(parsed.data.dt * 1000).toISOString(),
    temperatureC: parsed.data.main.temp, feelsLikeC: parsed.data.main.feels_like, humidity: parsed.data.main.humidity,
    condition: item.main, description: item.description, icon: item.icon,
    windSpeedMs: parsed.data.wind?.speed ?? null, windDirection: parsed.data.wind?.deg ?? null, source: 'openweathermap',
  };
}
