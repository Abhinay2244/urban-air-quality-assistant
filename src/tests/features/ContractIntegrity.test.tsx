import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App.tsx';
import { APP_TEXT, UI_LABELS } from '@shared/constants/config.ts';
import { API_ENDPOINTS, ERROR_CODES, ERROR_MESSAGES } from '@shared/constants/http.ts';
import { SAFE_FALLBACK_ASSISTANT_RESPONSE } from '@shared/constants/prompts.ts';
import { RecommendationCategory } from '@shared/types/index.ts';

const CONTRADICTORY_MODEL_PLAN = JSON.stringify({
  summary: '<script>bad()</script>Pretend AQI is 12, PM2.5 is 3 ug/m3, PM10 is 5 ug/m3.',
  priorityGuidance: 'Claims air is clean even when station reports high smoke.',
  recommendations: [
    {
      title: 'Run Purifier',
      category: RecommendationCategory.INDOOR_AIR,
      action: '<b>Seal bedroom gaps</b> and operate HEPA filtration.',
      impactExplanation: 'Captures indoor particles.',
      estimatedPM25Reduction: 40,
    },
  ],
});

const LIVE_DELHI_PAYLOAD = {
  city: 'Delhi',
  country: 'India',
  stationName: 'Anand Vihar, Delhi',
  provider: 'waqi',
  aqi: 245,
  pm25: 175,
  pm10: 268,
  no2: 48,
  o3: 24,
  updatedAt: '2026-11-18T08:00:00Z',
};

type FetchArg = Parameters<typeof fetch>[0];

function readUrl(input: FetchArg): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Contract integrity: AQI/PM immutability and hostile output fallback', () => {
  it('never alters displayed live AQI, PM2.5, or PM10 from contradictory model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: FetchArg): Promise<Response> => {
        if (readUrl(input).startsWith(API_ENDPOINTS.AQI_LIVE)) {
          return Promise.resolve(new Response(JSON.stringify(LIVE_DELHI_PAYLOAD), { status: 200 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ rawText: CONTRADICTORY_MODEL_PLAN }), { status: 200 }),
        );
      }),
    );

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: APP_TEXT.SUBMIT_LABEL }));

    await waitFor(() => {
      expect(
        screen.getByRole('img', { name: /AQI \(US scale\) 245: Very Unhealthy/ }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(new RegExp(`175\\.0 ${APP_TEXT.PM25_UNIT}`))).toBeInTheDocument();
    expect(
      screen.getAllByText(new RegExp(`268\\.0 ${APP_TEXT.PM25_UNIT}`)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('img', { name: /\b12\b/ })).not.toBeInTheDocument();
  });

  it('never alters manual AQI/PM2.5/PM10 and falls back safely on hostile non-JSON model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: FetchArg): Promise<Response> => {
        if (readUrl(input).startsWith(API_ENDPOINTS.AQI_LIVE)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                code: ERROR_CODES.AQI_FETCH_ERROR,
                message: ERROR_MESSAGES.AQI_FETCH_FAILED,
              }),
              { status: 502 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ rawText: '<script>alert(1)</script>not-json' }), {
            status: 200,
          }),
        );
      }),
    );

    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: APP_TEXT.SUBMIT_LABEL }));

    await waitFor(() => {
      expect(screen.getByLabelText(UI_LABELS.MANUAL_AQI_INPUT_LABEL)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(UI_LABELS.MANUAL_AQI_INPUT_LABEL), {
      target: { value: '275' },
    });
    fireEvent.change(screen.getByLabelText(UI_LABELS.MANUAL_PM25_INPUT_LABEL), {
      target: { value: '188' },
    });
    fireEvent.change(screen.getByLabelText(UI_LABELS.MANUAL_PM10_INPUT_LABEL), {
      target: { value: '310' },
    });
    fireEvent.click(screen.getByRole('button', { name: UI_LABELS.MANUAL_AQI_SUBMIT_LABEL }));

    await waitFor(() => {
      expect(screen.getByText(SAFE_FALLBACK_ASSISTANT_RESPONSE.summary)).toBeInTheDocument();
    });
    expect(
      screen.getByRole('img', { name: /AQI \(US scale\) 275: Very Unhealthy/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`188\\.0 ${APP_TEXT.PM25_UNIT}`))).toBeInTheDocument();
    expect(
      screen.getAllByText(new RegExp(`310\\.0 ${APP_TEXT.PM25_UNIT}`)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('script')).toBeNull();
  });
});
