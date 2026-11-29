import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runSingleModelWithRetry } from '../../../server/providers/geminiChain.ts';
import { getUpstreamStatus } from '../../../server/providers/geminiErrors.ts';
import { generateRecommendationsText } from '../../../server/routes/geminiHandler.ts';
import { DEFAULT_USER_PROFILE } from '@shared/constants/config.ts';
import { ERROR_MESSAGES, HTTP_STATUS } from '@shared/constants/http.ts';
import { ASSISTANT_SYSTEM_INSTRUCTION } from '@shared/constants/prompts.ts';
import { GEMINI_CONFIG, GEMINI_MODEL_CHAIN } from '@shared/constants/server.ts';
import {
  postRecommendationJson,
  SAMPLE_SERVER_AQI,
  VALID_GEMINI_PLAN_JSON,
  withEphemeralServer,
} from '../fixtures/serverHarness.ts';
import { createTestApp } from '../fixtures/testApp.ts';

const generateMock = vi.hoisted(() =>
  vi.fn<
    (params: { model: string; config?: Record<string, unknown> }) => Promise<{ text?: string }>
  >(),
);

vi.mock('@google/genai', async () =>
  (await import('../fixtures/serverHarness.ts')).mockGenAiModule(generateMock),
);

const apiErr = (status: number): Error & { status: number } =>
  Object.assign(new Error('Upstream error'), { name: 'ApiError', status });
const calledModels = (): string[] => generateMock.mock.calls.map(([a]) => a.model);
const testApp = (): ReturnType<typeof createTestApp> =>
  createTestApp({ GEMINI_API_KEY: 'secret-test-key-xyz' });
const classifyStep = (err: unknown): 'skip' | 'busy' =>
  getUpstreamStatus(err) === 404 ? 'skip' : 'busy';

describe('server Gemini model chain and retry behavior', () => {
  const loggedChunks: string[] = [];
  const stderrChunks: string[] = [];

  beforeEach(() => {
    loggedChunks.length = 0;
    stderrChunks.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((c) =>
      Boolean(loggedChunks.push(String(c))),
    );
    vi.spyOn(process.stderr, 'write').mockImplementation((c) => {
      loggedChunks.push(String(c));
      return Boolean(stderrChunks.push(String(c)));
    });
  });

  afterEach(() => {
    generateMock.mockReset();
    vi.restoreAllMocks();
  });

  it('uses only verified public Gemini models and retries once on 503 with safe JSON logging', async () => {
    expect(GEMINI_MODEL_CHAIN).toEqual(['gemini-3.1-flash-lite']);
    generateMock
      .mockRejectedValueOnce(apiErr(503))
      .mockResolvedValueOnce({ text: VALID_GEMINI_PLAN_JSON });

    const start = Date.now();
    await withEphemeralServer(testApp, async (baseUrl) => {
      const res = await postRecommendationJson(baseUrl, DEFAULT_USER_PROFILE, SAMPLE_SERVER_AQI);
      expect(res.status).toBe(HTTP_STATUS.OK);
      expect(res.body).toEqual({ rawText: VALID_GEMINI_PLAN_JSON });
    });

    expect(Date.now() - start).toBeGreaterThanOrEqual(GEMINI_CONFIG.RETRY_DELAY_MS - 50);
    expect(calledModels()).toEqual([GEMINI_MODEL_CHAIN[0], GEMINI_MODEL_CHAIN[0]]);
    const secondConfig = generateMock.mock.calls[1]?.[0].config;
    expect(secondConfig).toEqual(
      expect.objectContaining({
        systemInstruction: ASSISTANT_SYSTEM_INSTRUCTION,
        responseMimeType: GEMINI_CONFIG.RESPONSE_MIME_TYPE,
        maxOutputTokens: GEMINI_CONFIG.MAX_OUTPUT_TOKENS,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      }),
    );
    expect(typeof secondConfig?.responseSchema).toBe('object');
    const logged = loggedChunks.join('');
    expect(logged).toContain(`"model":"${GEMINI_MODEL_CHAIN[0]}"`);
    expect(logged).toContain('"status":503');
    expect(logged).toContain('"Retrying Gemini model"');
    expect(logged).toContain('"Gemini model answered"');
    expect(logged).toContain('"requestId":"');
    expect(stderrChunks).toEqual([]);
    expect(logged).not.toContain('secret-test-key-xyz');
    expect(logged).not.toContain('"aqi":184');
  });

  it('logs fallback transitions cleanly when a chain step exhausts retries or skips on 404', async () => {
    const stepOpts = {
      ai: new GoogleGenAI({ apiKey: 'secret-test-key-xyz' }),
      model: 'gemini-3.1-flash-lite',
      nextModel: 'fallback-model',
      contents: 'prompt',
      timings: { retryDelayMs: 5, perAttemptTimeoutMs: 50, totalTimeoutMs: 200 },
      signal: new AbortController().signal,
      classify: classifyStep,
    };
    generateMock.mockRejectedValueOnce(apiErr(503)).mockRejectedValueOnce(apiErr(503));
    expect((await runSingleModelWithRetry({ ...stepOpts, requestId: 'req-fb-1' })).sawSkip).toBe(
      false,
    );
    generateMock.mockRejectedValueOnce(apiErr(404));
    expect((await runSingleModelWithRetry({ ...stepOpts, requestId: 'req-fb-2' })).sawSkip).toBe(
      true,
    );
    const logged = loggedChunks.join('');
    expect(logged).toContain('"reason":"retry_exhausted"');
    expect(logged).toContain('"reason":"skip"');
    expect(stderrChunks).toEqual([]);
  });

  it('fails fast on 404, returns 503 busy on 503/429 exhaustion, and enforces total cap', async () => {
    generateMock.mockRejectedValueOnce(apiErr(404));
    const start = Date.now();
    await withEphemeralServer(testApp, async (baseUrl) => {
      const res = await postRecommendationJson(baseUrl, DEFAULT_USER_PROFILE, SAMPLE_SERVER_AQI);
      expect(res.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    });
    expect(Date.now() - start).toBeLessThan(GEMINI_CONFIG.RETRY_DELAY_MS);
    expect(calledModels()).toEqual([GEMINI_MODEL_CHAIN[0]]);

    generateMock.mockReset();
    GEMINI_MODEL_CHAIN.forEach((_, idx) => {
      const status = idx % 2 === 0 ? 503 : 429;
      generateMock.mockRejectedValueOnce(apiErr(status)).mockRejectedValueOnce(apiErr(status));
    });
    await withEphemeralServer(testApp, async (baseUrl) => {
      const res = await postRecommendationJson(baseUrl, DEFAULT_USER_PROFILE, SAMPLE_SERVER_AQI);
      expect(res.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
      expect(res.body).toMatchObject({ message: ERROR_MESSAGES.AI_SERVICE_BUSY });
    });
    expect(generateMock).toHaveBeenCalledTimes(GEMINI_MODEL_CHAIN.length * 2);
    expect(stderrChunks.join('')).toContain('request failed');

    generateMock.mockImplementation(() => new Promise(() => undefined));
    await expect(
      generateRecommendationsText(new GoogleGenAI({ apiKey: 'secret-test-key-xyz' }), 'prompt', {
        retryDelayMs: 10,
        perAttemptTimeoutMs: 20,
        totalTimeoutMs: 30,
      }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
