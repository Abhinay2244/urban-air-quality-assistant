import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../components/ErrorBoundary.tsx';
import { SectionCard } from '../../components/SectionCard.tsx';
import { EmptyRecommendationsState } from '../../features/assistant/EmptyRecommendationsState.tsx';
import { RecommendationCard } from '../../features/assistant/RecommendationCard.tsx';
import { WhyThesePanel } from '../../features/assistant/WhyThesePanel.tsx';
import { CitySuggestionsList } from '../../features/profile/CitySuggestionsList.tsx';
import { DEFAULT_USER_PROFILE, UI_LABELS } from '@shared/constants/config.ts';
import { SAMPLE_SCENARIOS } from '../../constants/samples.ts';
import { RecommendationCategory } from '@shared/types/index.ts';
import { MOCK_AQI_FIXTURE } from '../fixtures/assistantFixtures.ts';

function CrashChild(): never {
  throw new Error('Boom');
}

describe('UI component branch coverage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('CitySuggestionsList handles mousedown prevention, click, and Enter/Space keyboard selection', () => {
    const onSelect = vi.fn();
    render(
      <CitySuggestionsList
        listboxId="city-list"
        activeIndex={0}
        getOptionId={(i) => `opt-${i}`}
        onSelect={onSelect}
        suggestions={[
          { name: 'Delhi', admin1: 'Delhi', country: 'India', latitude: 28.61, longitude: 77.21 },
          { name: 'Goa', country: 'India', latitude: 15.29, longitude: 74.12 },
        ]}
      />,
    );

    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveTextContent('India');

    const first = options[0];
    const second = options[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (!first || !second) return;

    const mouseDownEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    first.dispatchEvent(mouseDownEvent);
    expect(mouseDownEvent.defaultPrevented).toBe(true);

    fireEvent.click(first);
    fireEvent.keyDown(second, { key: 'Enter' });
    fireEvent.keyDown(second, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(3);
  });

  it('EmptyRecommendationsState invokes onSelectSample when a scenario button is clicked', () => {
    const onSelectSample = vi.fn();
    render(<EmptyRecommendationsState onSelectSample={onSelectSample} />);
    const firstScenario = SAMPLE_SCENARIOS[0];
    expect(firstScenario).toBeDefined();
    if (!firstScenario) return;

    fireEvent.click(screen.getByRole('button', { name: new RegExp(firstScenario.label) }));
    expect(onSelectSample).toHaveBeenCalledWith(firstScenario.profile);
  });

  it('RecommendationCard, WhyThesePanel, SectionCard, and ErrorBoundary cover optional prop branches', () => {
    render(
      <>
        <SectionCard title="No Subtitle Card">
          <WhyThesePanel
            profile={{ ...DEFAULT_USER_PROFILE, hasRespiratoryCondition: true }}
            aqiData={null}
          />
          <WhyThesePanel
            profile={{
              ...DEFAULT_USER_PROFILE,
              hasChildren: false,
              hasElderly: false,
              hasRespiratoryCondition: true,
            }}
            aqiData={{
              city: MOCK_AQI_FIXTURE.city,
              country: MOCK_AQI_FIXTURE.country,
              aqi: MOCK_AQI_FIXTURE.aqi,
              pm25: MOCK_AQI_FIXTURE.pm25,
              category: MOCK_AQI_FIXTURE.category,
            }}
          />
        </SectionCard>
        <ul>
          <RecommendationCard
            item={{
              title: 'Run Purifier',
              category: RecommendationCategory.INDOOR_AIR,
              action: 'Close bedroom doors and filter air.',
              impactExplanation: 'Lowers indoor particles.',
              estimatedPM25Reduction: 35,
            }}
          />
        </ul>
      </>,
    );

    expect(screen.getByText('Standard')).toBeInTheDocument();
    expect(screen.getAllByText(UI_LABELS.HAS_RESPIRATORY_LABEL).length).toBeGreaterThanOrEqual(2);

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { reload: reloadSpy },
    });

    render(
      <ErrorBoundary>
        <CrashChild />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: /reload/i }));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
