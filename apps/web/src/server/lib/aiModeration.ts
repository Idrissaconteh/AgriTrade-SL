import { AppError } from './errors';

const MODEL = 'omni-moderation-latest';
const ENDPOINT = 'https://api.openai.com/v1/moderations';
const REQUEST_TIMEOUT_MS = 10_000;

export function aiModerationEnabled(): boolean {
  return process.env.AI_MODERATION_ENABLED?.trim().toLowerCase() === 'true'
    && !!process.env.OPENAI_API_KEY?.trim();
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

export async function reviewTextWithAi(text: string): Promise<{ model: string; flaggedCategories: string[] }> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!aiModerationEnabled() || !apiKey) {
    throw new AppError('AI_REVIEW_DISABLED', 503, 'AI review is not enabled. Existing moderation is still available.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, input: text }),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new AppError('AI_REVIEW_UNAVAILABLE', 503, 'AI review is temporarily unavailable. Please try again later.');
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new AppError('AI_REVIEW_INVALID_RESPONSE', 503, 'The AI review service returned an invalid response.');
    }
    return { model: MODEL, flaggedCategories: flaggedModerationCategories(data) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      controller.signal.aborted ? 'AI_REVIEW_TIMEOUT' : 'AI_REVIEW_UNAVAILABLE',
      503,
      controller.signal.aborted ? 'AI review timed out. Please try again later.' : 'AI review is temporarily unavailable. Please try again later.',
    );
  } finally {
    clearTimeout(timeout);
  }
}
