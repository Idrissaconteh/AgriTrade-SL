import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { locations, stores } from '@/server/db/schema';
import { AppError, Invalid } from '@/server/lib/errors';
import { now } from '@/server/lib/time';

const sierraleoneBounds = { minLat: 6.8, maxLat: 10.1, minLon: -13.5, maxLon: -10.2 };
const resultSchema = z.object({
  place_id: z.union([z.string(), z.number()]).optional(),
  display_name: z.string(), lat: z.string(), lon: z.string(), type: z.string().optional(),
  importance: z.number().optional(), address: z.record(z.string(), z.string()).optional(),
});

export interface LocationCandidate {
  latitude: number;
  longitude: number;
  label: string;
  confidence: number;
  precision: 'address' | 'town' | 'district' | 'region';
  source: 'openstreetmap';
}

type LocationAiProvider = 'gemini' | 'opencode' | 'openai';

const providerDefaults: Record<LocationAiProvider, { endpoint: string; model: string }> = {
  gemini: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash' },
  opencode: { endpoint: 'https://opencode.ai/inference/openai/v1', model: 'deepseek-v4.1-flash-free' },
  openai: { endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
};

function configuredProviders(): LocationAiProvider[] {
  const configured = process.env.AI_LOCATION_PROVIDER?.split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value): value is LocationAiProvider => value in providerDefaults);
  return configured?.length ? [...new Set(configured)] : ['openai'];
}

function providerConfig(provider: LocationAiProvider) {
  const defaults = providerDefaults[provider];
  const prefix = provider === 'gemini' ? 'GEMINI' : provider === 'opencode' ? 'OPENCODE' : 'OPENAI';
  return {
    key: process.env[`${prefix}_API_KEY`]?.trim(),
    endpoint: (process.env[`${prefix}_BASE_URL`]?.trim() || defaults.endpoint).replace(/\/+$/, ''),
    model: process.env[`${prefix}_LOCATION_MODEL`]?.trim() || defaults.model,
  };
}

async function requestAddressNormalisation(provider: LocationAiProvider, address: string, districtName?: string | null) {
  const config = providerConfig(provider);
  if (!config.key) throw new AppError('AI_LOCATION_NOT_CONFIGURED', 503, `${provider} is not configured.`);
  const response = await fetch(`${config.endpoint}/chat/completions`, {
    method: 'POST', headers: { authorization: `Bearer ${config.key}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ model: config.model, temperature: 0, max_tokens: 80, messages: [
      { role: 'system', content: 'Normalize a Sierra Leone farm or store address for OpenStreetMap geocoding. Return only one concise address string. Never invent a house number or landmark.' },
      { role: 'user', content: `District: ${districtName ?? 'unknown'}\nAddress: ${address}` },
    ] }),
  });
  if (!response.ok) {
    let providerCode = '';
    try {
      const errorBody = await response.json() as { error?: { code?: string; type?: string } };
      providerCode = errorBody.error?.code ?? errorBody.error?.type ?? '';
    } catch { /* The provider may return an empty/non-JSON response. */ }
    console.error('AI location provider rejected request', { provider, status: response.status, code: providerCode, model: config.model });
    if (response.status === 401) throw new AppError('AI_INVALID_KEY', 503, `${provider} rejected its API key.`);
    if (response.status === 403) throw new AppError('AI_ACCESS_DENIED', 503, `${provider} denied access to the configured model.`);
    if (response.status === 404) throw new AppError('AI_MODEL_UNAVAILABLE', 503, `The configured ${provider} model (${config.model}) is unavailable.`);
    if (providerCode === 'insufficient_quota' || providerCode === 'credit_balance_exhausted') throw new AppError('AI_QUOTA_EXHAUSTED', 503, `${provider} has no remaining quota.`);
    if (response.status === 429) throw new AppError('AI_RATE_LIMITED', 503, `${provider} is rate-limiting requests.`);
    throw new AppError('AI_PROVIDER_ERROR', 503, `${provider} rejected the location request.`);
  }
  const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const normalized = body.choices?.[0]?.message?.content?.trim();
  if (!normalized || normalized.length < 5 || normalized.length > 250) throw new Error(`${provider} returned no usable address`);
  return normalized;
}

async function aiNormaliseAddress(address: string, districtName?: string | null) {
  if (process.env.AI_LOCATION_ENABLED?.trim().toLowerCase() !== 'true') {
    throw new AppError('AI_LOCATION_NOT_CONFIGURED', 503, 'AI vendor location is disabled. Set AI_LOCATION_ENABLED=true on the web server.');
  }
  let lastError: unknown;
  for (const provider of configuredProviders()) {
    try {
      return await requestAddressNormalisation(provider, address, districtName);
    } catch (error) {
      lastError = error;
      console.error('AI location provider failed; trying the next configured provider', { provider, error: error instanceof Error ? error.message : error });
    }
  }
  if (lastError instanceof AppError && lastError.code === 'AI_LOCATION_NOT_CONFIGURED') {
    throw new AppError('AI_LOCATION_NOT_CONFIGURED', 503, 'No configured AI location provider has an API key. Add GEMINI_API_KEY, OPENCODE_API_KEY, or OPENAI_API_KEY.');
  }
  throw new AppError('AI_LOCATION_FAILED', 503, 'All configured AI address assistants are temporarily unavailable. Please try the map lookup again.');
}

function precisionOf(r: z.infer<typeof resultSchema>): LocationCandidate['precision'] {
  if (r.type === 'house' || r.type === 'building') return 'address';
  if (r.type === 'town' || r.type === 'village' || r.type === 'city') return 'town';
  if (r.type === 'administrative' && /district/i.test(r.display_name)) return 'district';
  return 'region';
}

function confidenceOf(r: z.infer<typeof resultSchema>, query: string) {
  const precision = precisionOf(r);
  const base = precision === 'address' ? 96 : precision === 'town' ? 84 : precision === 'district' ? 72 : 58;
  const importance = Math.min(4, Math.max(0, Math.round((r.importance ?? 0) * 10)));
  const addressMatch = r.display_name.toLowerCase().includes(query.split(',')[0].trim().toLowerCase()) ? 4 : 0;
  return Math.min(99, base + importance + addressMatch);
}

export async function geocodeVendorAddress(address: string, districtName?: string | null): Promise<LocationCandidate | null> {
  const rawAddress = address.trim();
  const usableAddress = rawAddress.length >= 5 && !/^no address$/i.test(rawAddress);
  let normalizedAddress: string | null = null;
  try {
    normalizedAddress = await aiNormaliseAddress(rawAddress, districtName);
  } catch (error) {
    // AI improves messy addresses but must not prevent district or raw-address lookup.
    console.error('AI address normalization unavailable; continuing with direct geocoding', error instanceof Error ? error.message : error);
  }
  const queries = [
    normalizedAddress && [normalizedAddress, districtName, 'Sierra Leone'],
    usableAddress && [rawAddress, districtName, 'Sierra Leone'],
    districtName && [districtName, 'Sierra Leone'],
  ].filter((parts): parts is string[] => Array.isArray(parts))
    .map((parts) => parts.filter(Boolean).join(', '))
    .filter((query, index, all) => query.length >= 8 && all.indexOf(query) === index);
  for (const query of queries) {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.search = new URLSearchParams({ q: query, format: 'jsonv2', limit: '5', addressdetails: '1', countrycodes: 'sl' }).toString();
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'AgriTrade-SL/1.0 vendor-location-assist' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) continue;
      const payload = await response.json();
      if (!Array.isArray(payload) || !payload.length) continue;
      for (const item of payload) {
        const parsed = resultSchema.safeParse(item);
        if (!parsed.success) continue;
        const latitude = Number(parsed.data.lat); const longitude = Number(parsed.data.lon);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < sierraleoneBounds.minLat || latitude > sierraleoneBounds.maxLat || longitude < sierraleoneBounds.minLon || longitude > sierraleoneBounds.maxLon) continue;
        return { latitude, longitude, label: parsed.data.display_name, confidence: confidenceOf(parsed.data, query), precision: precisionOf(parsed.data), source: 'openstreetmap' };
      }
    } catch { /* Try the next query variant. */ }
  }
  return null;
}

export async function geocodePreview(addressRaw: unknown, districtIdRaw: unknown) {
  const address = z.string().trim().min(5).max(250).parse(addressRaw);
  const districtId = z.string().uuid().parse(districtIdRaw);
  const [district] = await db.select({ name: locations.name }).from(locations).where(and(eq(locations.id, districtId), eq(locations.type, 'district')));
  if (!district) throw Invalid('Choose a district from the list.');
  return { address, district: district.name, candidate: await geocodeVendorAddress(address, district.name) };
}

export async function saveStoreLocation(storeId: string, address: string, districtName: string | null) {
  const candidate = await geocodeVendorAddress(address, districtName);
  await db.update(stores).set({
    address, latitude: candidate?.latitude ?? null, longitude: candidate?.longitude ?? null,
    locationLabel: candidate?.label ?? null, locationConfidence: candidate?.confidence ?? null,
    locationPrecision: candidate?.precision ?? null, locationSource: candidate?.source ?? null,
    locationUpdatedAt: now(), locationApprovedAt: null, locationApprovedBy: null, updatedAt: now(),
  }).where(eq(stores.id, storeId));
  return candidate;
}
