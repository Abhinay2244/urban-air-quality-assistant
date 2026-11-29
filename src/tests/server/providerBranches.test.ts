import { GoogleGenAI } from '@google/genai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logGeminiAttemptOutcome } from '../../../server/providers/geminiLogging.ts';
import { invokeGeminiModel } from '../../../server/providers/geminiTransport.ts';
import {
  fetchOpenMeteoHourlyByCity,
  searchIndianCities,
} from '../../../server/providers/hourlyForecastProvider.ts';
import {
  buildOpenMeteoPayload,
  selectGeocodedLocation,
} from '../../../server/providers/openMeteoMapper.ts';
import { fetchFromWaqi } from '../../../server/providers/waqiProvider.ts';

describe('server provider and logging edge branches', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs deferrals (429/404/TimeoutError/unknown) and non-Error terminal errors safely', () => {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((c) => Boolean(out.push(String(c))));
    vi.spyOn(process.stderr, 'write').mockImplementation((c) => Boolean(err.push(String(c))));

    const model = 'gemini-3.1-flash-lite';
    const cases: readonly { error: unknown; recoverable: boolean; expected: string }[] = [
      { error: { status: 429 }, recoverable: true, expected: '"reason":"rate_limited"' },
      { error: { status: 404 }, recoverable: true, expected: '"reason":"model_not_found"' },
      {
        error: Object.assign(new Error('Timed out'), { name: 'TimeoutError' }),
        recoverable: true,
        expected: '"reason":"timeout"',
      },
      { error: { status: 500 }, recoverable: true, expected: '"reason":"upstream_unavailable"' },
      {
        error: { name: 'CustomSdkFailure' },
        recoverable: false,
        expected: '"errorType":"CustomSdkFailure"',
      },
      { error: 'raw-string-error', recoverable: false, expected: '"errorType":"string"' },
    ];
    for (const c of cases) {
      logGeminiAttemptOutcome({ context: 'Gemini Test', model, ...c, requestId: 'req-1' });
    }
    const combined = [...out, ...err].join('');
    for (const c of cases) expect(combined).toContain(c.expected);
  });

  it('aborts in-flight invokeGeminiModel when totalSignal aborts early', async () => {
    const controller = new AbortController();
    const ai = new GoogleGenAI({ apiKey: 'test-key' });
    vi.spyOn(ai.models, 'generateContent').mockImplementation(
      () => new Promise<never>(() => undefined),
    );
    const pending = invokeGeminiModel({
      ai,
      model: 'gemini-3.1-flash-lite',
      contents: 'prompt',
      perAttemptTimeoutMs: 5000,
      totalSignal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('normalizes WAQI station fallback, missing metrics, and non-ok feed status', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            data: { aqi: 185, city: { name: 'Station Only', geo: [28.6, 77.2] } },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error' }), { status: 200 }));

    const now = (): number => Date.UTC(2026, 10, 20, 10, 0, 0);
    const okPayload = await fetchFromWaqi({ city: 'X' }, 'k', { fetch: fetchMock, now });
    expect(okPayload).toMatchObject({
      city: 'Station Only',
      pm25: 0,
      no2: 0,
      o3: 0,
      updatedAt: '2026-11-20T10:00:00.000Z',
    });
    expect(await fetchFromWaqi({ city: 'Delhi' }, 'k', { fetch: fetchMock, now })).toBeNull();
  });

  it('handles Open-Meteo mapper fallbacks and hourly city coordinate enrichment', async () => {
    const invalidLoc = selectGeocodedLocation({ results: [{ name: 'Bad', latitude: 'x' }] }, 'X');
    expect(invalidLoc).toEqual({ status: 'not_found' });

    const now = (): number => Date.UTC(2026, 10, 20, 12, 0, 0);
    const resolved = {
      coords: { latitude: 28.61, longitude: 77.21 },
      resolvedCity: 'Delhi',
      country: 'India',
      countryCode: 'IN',
    };
    expect(buildOpenMeteoPayload({ current: {} }, resolved, { city: 'Delhi' }, now)).toBeNull();
    expect(
      buildOpenMeteoPayload({ current: { us_aqi: 99.6 } }, resolved, { city: 'Delhi' }, now),
    ).toMatchObject({ aqi: 100, pm25: 0, no2: 0, o3: 0, updatedAt: '2026-11-20T12:00:00.000Z' });

    const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        okJson({
          results: [
            {
              name: 'Delhi',
              country: 'Canada',
              country_code: 'CA',
              latitude: 42.8,
              longitude: -80.5,
            },
            {
              name: 'Delhi',
              country: 'India',
              country_code: 'IN',
              latitude: 28.61,
              longitude: 77.21,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(okJson({ hourly: { time: ['2026-11-20T13:00'], pm2_5: [65] } }))
      .mockResolvedValueOnce(new Response('bad', { status: 500 }))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(okJson({}));

    const enriched = await fetchOpenMeteoHourlyByCity('Delhi', fetchMock);
    expect(enriched.coords).toEqual({ latitude: 28.61, longitude: 77.21 });
    expect(enriched.hourlyPm25).toHaveLength(1);
    expect(await fetchOpenMeteoHourlyByCity('Delhi', fetchMock)).toEqual({});
    expect(await fetchOpenMeteoHourlyByCity('Delhi', fetchMock)).toEqual({});
    expect(await searchIndianCities('Delhi', fetchMock)).toEqual([]);
  });
});
