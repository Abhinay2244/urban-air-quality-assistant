import { GoogleGenAI } from '@google/genai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRecommendationsCacheKey,
  createRecommendationsCache,
} from '../../../server/providers/geminiCache.ts';
import { generateRecommendationsText } from '../../../server/routes/geminiHandler.ts';
import { DEFAULT_USER_PROFILE } from '@shared/constants/config.ts';
import { HTTP_STATUS } from '@shared/constants/http.ts';
import { GEMINI_MODEL_CHAIN } from '@shared/constants/server.ts';
import {
  AqiCategoryId,
  type AqiData,
  CommuteMode,
  FamilyType,
  HomeType,
} from '@shared/types/index.ts';
import {
  postRecommendationJson,
  VALID_GEMINI_PLAN_JSON,
  withEphemeralServer,
} from '../fixtures/serverHarness.ts';
import { createTestApp } from '../fixtures/testApp.ts';

const generateMock = vi.hoisted(() =>
  vi.fn<(params: { model: string }) => Promise<{ text?: string }>>(),
);

vi.mock('@google/genai', async () =>
  (await import('../fixtures/serverHarness.ts')).mockGenAiModule(generateMock),
);

const BASE_AQI: AqiData = {
  city: 'Delhi',
  country: 'India',
  aqi: 184,
  pm25: 105,
  category: AqiCategoryId.UNHEALTHY,
};

describe('Gemini per-attempt timeout fallback and recommendations cache', () => {
  afterEach(() => {
    generateMock.mockReset();
    vi.restoreAllMocks();
  });

  it('fails fast on per-attempt timeout without sleeping for retry backoff', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    generateMock.mockImplementationOnce(() => new Promise(() => undefined));

    const ai = new GoogleGenAI({ apiKey: 'test-key' });
    const start = Date.now();
    await expect(
      generateRecommendationsText(ai, 'prompt', {
        retryDelayMs: 200,
        perAttemptTimeoutMs: 25,
        totalTimeoutMs: 500,
      }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });

    expect(Date.now() - start).toBeLessThan(200);
    expect(generateMock.mock.calls.map(([a]) => a.model)).toEqual([GEMINI_MODEL_CHAIN[0]]);
  });

  it('supports cache hit, TTL miss, and oldest-first FIFO eviction', () => {
    const cache = createRecommendationsCache(1000, 2);
    cache.set('k1', 'p1', 100);
    cache.set('k2', 'p2', 200);
    expect(cache.get('k1', 500)).toBe('p1');

    cache.set('k3', 'p3', 600);
    expect(cache.size()).toBe(2);
    expect(cache.get('k1', 600)).toBeNull();
    expect(cache.get('k2', 600)).toBe('p2');
    expect(cache.get('k2', 1200)).toBeNull();
  });

  it('isolates cache keys by city, persona, sensitivity, commute, home, AQI bucket, and hour', () => {
    const now = new Date('2026-11-25T10:15:00Z');
    const nextHour = new Date('2026-11-25T11:15:00Z');
    const baseKey = buildRecommendationsCacheKey(DEFAULT_USER_PROFILE, BASE_AQI, now);
    const sameBucketKey = buildRecommendationsCacheKey(
      DEFAULT_USER_PROFILE,
      { ...BASE_AQI, aqi: 181 },
      now,
    );
    const keys = [
      baseKey,
      buildRecommendationsCacheKey(
        { ...DEFAULT_USER_PROFILE, city: 'Mumbai' },
        { ...BASE_AQI, city: 'Mumbai' },
        now,
      ),
      buildRecommendationsCacheKey(
        { ...DEFAULT_USER_PROFILE, familyType: FamilyType.STUDENT },
        BASE_AQI,
        now,
      ),
      buildRecommendationsCacheKey(
        { ...DEFAULT_USER_PROFILE, hasRespiratoryCondition: true },
        BASE_AQI,
        now,
      ),
      buildRecommendationsCacheKey(
        { ...DEFAULT_USER_PROFILE, commuteMode: CommuteMode.WALK_OR_BIKE },
        BASE_AQI,
        now,
      ),
      buildRecommendationsCacheKey(
        { ...DEFAULT_USER_PROFILE, homeType: HomeType.DETACHED_HOUSE },
        BASE_AQI,
        now,
      ),
      buildRecommendationsCacheKey(DEFAULT_USER_PROFILE, BASE_AQI, nextHour),
    ];

    expect(sameBucketKey).toBe(baseKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('serves cached valid plans over HTTP and skips caching errors or fallback responses', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    generateMock
      .mockResolvedValueOnce({ text: 'not-valid-json' })
      .mockResolvedValueOnce({ text: VALID_GEMINI_PLAN_JSON });

    await withEphemeralServer(
      () => createTestApp({ GEMINI_API_KEY: 'test-key' }),
      async (baseUrl) => {
        const first = await postRecommendationJson(baseUrl, DEFAULT_USER_PROFILE, BASE_AQI);
        expect(first.status).toBe(HTTP_STATUS.OK);
        const second = await postRecommendationJson(baseUrl, DEFAULT_USER_PROFILE, BASE_AQI);
        expect(second.status).toBe(HTTP_STATUS.OK);
        const third = await postRecommendationJson(baseUrl, DEFAULT_USER_PROFILE, {
          ...BASE_AQI,
          aqi: 181,
        });
        expect(third.body).toEqual({ rawText: VALID_GEMINI_PLAN_JSON });
      },
    );

    expect(generateMock).toHaveBeenCalledTimes(2);
  });
});
