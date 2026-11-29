import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App.tsx';
import { APP_TEXT, PROFILE_OPTIONS, UI_LABELS } from '@shared/constants/config.ts';
import { API_ENDPOINTS } from '@shared/constants/http.ts';
import { UI_COPY } from '../../constants/uiTheme.ts';
import { RecommendationCategory } from '@shared/types/index.ts';

const MOCK_CITIES = [
  {
    name: 'Jaipur',
    admin1: 'Rajasthan',
    country: 'India',
    countryCode: 'IN',
    latitude: 26.91,
    longitude: 75.78,
  },
  {
    name: 'Jodhpur',
    admin1: 'Rajasthan',
    country: 'India',
    countryCode: 'IN',
    latitude: 26.23,
    longitude: 73.02,
  },
];
const MOCK_AQI = {
  city: 'Jaipur',
  country: 'India',
  stationName: 'Adarsh Nagar, Jaipur',
  provider: 'open-meteo',
  aqi: 162,
  pm25: 78,
  no2: 31,
  o3: 24,
  updatedAt: '2026-11-22T09:00:00Z',
};
const MOCK_PLAN = JSON.stringify({
  summary: 'Moderate winter smog in Jaipur.',
  priorityGuidance: 'Wear a fitted N95 mask outdoors.',
  recommendations: [
    {
      title: 'Run Indoor HEPA',
      category: RecommendationCategory.INDOOR_AIR,
      action: 'Operate bedroom filtration during evening peaks.',
      impactExplanation: 'Cuts indoor PM2.5.',
      estimatedPM25Reduction: 40,
    },
  ],
});

function readUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

afterEach(() => {
  document.documentElement.classList.remove('dark');
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Keyboard navigation, landmarks, heading hierarchy, and live regions', () => {
  it('enforces single landmarks, non-skipping headings h1->h2->h3->h4, and single polite live region', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request) => {
        if (readUrl(input).startsWith(API_ENDPOINTS.AQI_LIVE)) {
          return Promise.resolve(new Response(JSON.stringify(MOCK_AQI), { status: 200 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ rawText: MOCK_PLAN }), { status: 200 }),
        );
      }),
    );

    const { container } = render(<App />);
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: APP_TEXT.SUBMIT_LABEL }));
    await waitFor(() => {
      expect(screen.getByText(UI_LABELS.SECTION_HEALTH_ALERTS)).toBeInTheDocument();
    });

    const levels = Array.from(container.querySelectorAll('h1, h2, h3, h4')).map((el) =>
      Number(el.tagName.slice(1)),
    );
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i += 1) {
      expect((levels[i] ?? 1) - (levels[i - 1] ?? 1)).toBeLessThanOrEqual(1);
    }
  });

  it('supports keyboard focus, chip/segmented/theme toggles, and combobox Enter/Escape navigation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ cities: MOCK_CITIES }), { status: 200 })),
      ),
    );
    render(<App />);

    const skipLink = screen.getByRole('link', { name: APP_TEXT.SKIP_TO_MAIN_CONTENT });
    expect(Array.from(document.querySelectorAll('a, button, input'))[0]).toBe(skipLink);

    const themeBtn = screen.getByRole('button', { name: UI_COPY.THEME_TOGGLE_DARK });
    themeBtn.focus();
    expect(themeBtn).toHaveFocus();
    fireEvent.click(themeBtn);
    expect(themeBtn).toHaveAttribute('aria-pressed', 'true');

    const cityInput = screen.getByRole('combobox', { name: UI_LABELS.CITY_LABEL });
    fireEvent.change(cityInput, { target: { value: 'Ja' } });
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(2);
    });

    fireEvent.keyDown(cityInput, { key: 'ArrowDown' });
    fireEvent.keyDown(cityInput, { key: 'Enter' });
    expect(cityInput).toHaveValue('Jaipur');
    expect(cityInput).toHaveAttribute('aria-expanded', 'false');

    fireEvent.change(cityInput, { target: { value: 'Jo' } });
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(2);
    });
    fireEvent.keyDown(cityInput, { key: 'Escape' });
    expect(cityInput).toHaveAttribute('aria-expanded', 'false');

    const childChip = screen.getByRole('button', { name: UI_LABELS.HAS_CHILDREN_LABEL });
    const wasPressed = childChip.getAttribute('aria-pressed');
    fireEvent.click(childChip);
    expect(childChip).toHaveAttribute('aria-pressed', wasPressed === 'true' ? 'false' : 'true');

    const houseBtn = screen.getByRole('button', { name: PROFILE_OPTIONS.HOME_TYPES[1].label });
    fireEvent.click(houseBtn);
    expect(houseBtn).toHaveAttribute('aria-pressed', 'true');
  });
});
