import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiModerationEnabled, flaggedModerationCategories, reviewTextWithAi } from '@/server/lib/aiModeration';

describe('optional AI listing moderation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('is disabled unless both the feature flag and server key are configured', () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('AI_MODERATION_ENABLED', 'true');
    expect(aiModerationEnabled()).toBe(false);
    vi.stubEnv('OPENAI_API_KEY', 'server-test-key');
    expect(aiModerationEnabled()).toBe(true);
    vi.stubEnv('AI_MODERATION_ENABLED', 'false');
    expect(aiModerationEnabled()).toBe(false);
  });

  it('returns only categories explicitly flagged by the provider', () => {
    expect(flaggedModerationCategories({
      results: [{ categories: { harassment: true, hate: false, violence: true } }],
    })).toEqual(['harassment', 'violence']);
  });

  it('surfaces malformed provider results instead of presenting a success-shaped response', () => {
    expect(() => flaggedModerationCategories({ results: [] })).toThrow('invalid response');
  });

  it('sends a bounded review to the provider and returns the flagged categories', async () => {
    vi.stubEnv('AI_MODERATION_ENABLED', 'true');
    vi.stubEnv('OPENAI_API_KEY', 'server-test-key');
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.headers).toEqual({ authorization: 'Bearer server-test-key', 'content-type': 'application/json' });
      expect(JSON.parse(String(init?.body))).toEqual({ model: 'omni-moderation-latest', input: 'Produce: cassava' });
      return Response.json({ results: [{ categories: { harassment: false, violence: true } }] });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(reviewTextWithAi('Produce: cassava')).resolves.toEqual({
      model: 'omni-moderation-latest',
      flaggedCategories: ['violence'],
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
