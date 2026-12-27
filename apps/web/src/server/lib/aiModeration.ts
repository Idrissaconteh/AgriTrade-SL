import { AppError } from './errors';

const OPENAI_MODEL = 'omni-moderation-latest';
const OPENAI_ENDPOINT = 'https://api.openai.com/v1/moderations';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_MODEL = 'gemini-3.8-flash';
const REQUEST_TIMEOUT_MS = 10_000;
type ModerationProvider = 'gemini' | 'openai';

function configuredProviders(): ModerationProvider[] {
  const values = process.env.AI_MODERATION_PROVIDER?.split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value): value is ModerationProvider => value === 'gemini' || value === 'openai');
  return values?.length ? [...new Set(values)] : ['openai'];
}

export function aiModerationEnabled(): boolean {
  if (process.env.AI_MODERATION_ENABLED?.trim().toLowerCase() !== 'true') return false;
  return configuredProviders().some((provider) => provider === 'gemini'
    ? !!process.env.GEMINI_API_KEY?.trim()
    : !!process.env.OPENAI_API_KEY?.trim());
}

export function flaggedModerationCategories(data: unknown): string[] {
  if (!data || typeof data !== 'object') throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results) || !results[0] || typeof results[0] !== 'object') {
    throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
  }
  const categories = (results[0] as { categories?: unknown }).categories;
  if (!categories || typeof categories !== 'object' || Array.isArray(categories)) {
    throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
  }
  return Object.entries(categories).filter(([, flagged]) => flagged === true).map(([category]) => category);
}

function flaggedGeminiCategories(data: unknown): string[] {
  if (!data || typeof data !== 'object') throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
  const categories = (data as { flaggedCategories?: unknown }).flaggedCategories;
  if (!Array.isArray(categories) || categories.some((category) => typeof category !== 'string')) {
    throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
  }
  return [...new Set(categories.map((category) => category.trim()).filter(Boolean))];
}

function timeoutSignal() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return { controller, timeout };
}

async function reviewWithOpenAi(text: string) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new AppError('AI_REVIEW_NOT_CONFIGURED', 503, 'OpenAI moderation is not configured.');
  const { controller, timeout } = timeoutSignal();
  try {
    const response = await fetch(OPENAI_ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: OPENAI_MODEL, input: text }),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new AppError('AI_REVIEW_UNAVAILABLE', 503, 'OpenAI moderation is temporarily unavailable.');
    let data: unknown;
    try { data = await response.json(); } catch { throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.'); }
    return { model: OPENAI_MODEL, flaggedCategories: flaggedModerationCategories(data) };
  } finally {
    clearTimeout(timeout);
  }
}

async function reviewWithGemini(text: string) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new AppError('AI_REVIEW_NOT_CONFIGURED', 503, 'Gemini moderation is not configured.');
  const model = process.env.GEMINI_MODERATION_MODEL?.trim() || GEMINI_MODEL;
  const { controller, timeout } = timeoutSignal();
  try {
    const response = await fetch(`${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'You are a marketplace content-safety classifier. Return JSON only. Flag only clear violations in the supplied listing text. Do not flag ordinary farm produce, prices, locations, or respectful complaints.' }] },
        contents: [{ role: 'user', parts: [{ text: `Classify this listing text:\n${text}` }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: { flaggedCategories: { type: 'ARRAY', items: { type: 'STRING' } } },
            required: ['flaggedCategories'],
          },
        },
      }),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new AppError('AI_REVIEW_UNAVAILABLE', 503, 'Gemini moderation is temporarily unavailable.');
    const body = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const raw = body.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
    if (!raw) throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned invalid JSON.'); }
    return { model, flaggedCategories: flaggedGeminiCategories(parsed) };
  } finally {
    clearTimeout(timeout);
  }
}

export async function reviewTextWithAi(text: string): Promise<{ model: string; flaggedCategories: string[] }> {
  if (!aiModerationEnabled()) {
    throw new AppError('AI_REVIEW_DISABLED', 503, 'AI review is not enabled. Existing moderation is still available.');
  }
  let lastError: unknown;
  for (const provider of configuredProviders()) {
    try {
      return provider === 'gemini' ? await reviewWithGemini(text) : await reviewWithOpenAi(text);
    } catch (error) {
      lastError = error;
      console.error('AI moderation provider failed; trying the next configured provider', { provider, error: error instanceof Error ? error.message : error });
    }
  }
  if (lastError instanceof AppError && lastError.code === 'AI_REVIEW_INVALID_RESPONSE') throw lastError;
  throw new AppError('AI_REVIEW_UNAVAILABLE', 503, 'AI review is temporarily unavailable. Please try again later.');
}
