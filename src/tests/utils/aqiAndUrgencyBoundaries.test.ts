import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_PROFILE } from '@shared/constants/config.ts';
import {
  AqiCategoryId,
  type AqiData,
  type AssistantResponse,
  CommuteMode,
  HomeType,
  RecommendationCategory,
  UrgencyLevel,
  type UserProfile,
} from '@shared/types/index.ts';
import { CONTEXT_RULE_TEMPLATES, SEVERE_ALERT_TEMPLATE } from '../../constants/urgencyTemplates.ts';
import { getAqiCategoryByValue } from '../../utils/aqiCalculations.ts';
import { applyUrgencyRules } from '../../utils/urgencyRules.ts';

const CATEGORY_BOUNDARIES: readonly (readonly [number, AqiCategoryId])[] = [
  [0, AqiCategoryId.GOOD],
  [50, AqiCategoryId.GOOD],
  [51, AqiCategoryId.MODERATE],
  [100, AqiCategoryId.MODERATE],
  [101, AqiCategoryId.UNHEALTHY_SENSITIVE],
  [150, AqiCategoryId.UNHEALTHY_SENSITIVE],
  [151, AqiCategoryId.UNHEALTHY],
  [200, AqiCategoryId.UNHEALTHY],
  [201, AqiCategoryId.VERY_UNHEALTHY],
  [300, AqiCategoryId.VERY_UNHEALTHY],
  [301, AqiCategoryId.HAZARDOUS],
  [500, AqiCategoryId.HAZARDOUS],
  [501, AqiCategoryId.HAZARDOUS],
  [650, AqiCategoryId.HAZARDOUS],
];

const SAMPLE_RESPONSE: AssistantResponse = {
  summary: 'Air quality summary.',
  priorityGuidance: 'Default plan guidance.',
  recommendations: [
    {
      title: 'Monitor Health',
      category: RecommendationCategory.HEALTH_ALERT,
      action: 'Check symptoms.',
      impactExplanation: 'Early awareness.',
      estimatedPM25Reduction: 15,
    },
    {
      title: 'Indoor Filtration',
      category: RecommendationCategory.INDOOR_AIR,
      action: 'Operate HEPA air purifier.',
      impactExplanation: 'Captures fine particulates.',
      estimatedPM25Reduction: 45,
    },
    {
      title: 'Daily Shift',
      category: RecommendationCategory.DAILY_ROUTINE,
      action: 'Reschedule errands.',
      impactExplanation: 'Avoids peak smog.',
      estimatedPM25Reduction: 20,
    },
  ],
  isFallback: false,
};

const HEALTHY_HOUSE: UserProfile = {
  ...DEFAULT_USER_PROFILE,
  hasChildren: false,
  hasElderly: false,
  hasRespiratoryCondition: false,
  commuteMode: CommuteMode.PUBLIC_TRANSIT,
  homeType: HomeType.DETACHED_HOUSE,
};

function makeAqi(aqi: number): AqiData {
  return {
    city: 'Delhi',
    country: 'India',
    aqi,
    pm25: Math.round(aqi * 0.6),
    category: getAqiCategoryByValue(aqi).id,
  };
}

function hasMaskAlert(res: AssistantResponse): boolean {
  return res.recommendations.some(
    (rec) =>
      rec.category === RecommendationCategory.HEALTH_ALERT &&
      rec.action.toLowerCase().includes('n95'),
  );
}

describe('US AQI category and urgencyRules exhaustive boundaries', () => {
  it.each(CATEGORY_BOUNDARIES)('maps AQI %i to US EPA category %s', (aqi, expectedCategory) => {
    expect(getAqiCategoryByValue(aqi).id).toBe(expectedCategory);
  });

  it('triggers N95/stay-indoors alerts at >=101 for every sensitive flag and >=151 for non-vulnerable', () => {
    const thresholdValues = [0, 50, 51, 100, 101, 150, 151, 200, 201, 300, 301, 500, 501];
    const sensitiveProfiles: readonly UserProfile[] = [
      { ...HEALTHY_HOUSE, hasChildren: true },
      { ...HEALTHY_HOUSE, hasElderly: true },
      { ...HEALTHY_HOUSE, hasRespiratoryCondition: true },
    ];

    for (const aqi of thresholdValues) {
      const healthyRes = applyUrgencyRules(SAMPLE_RESPONSE, HEALTHY_HOUSE, makeAqi(aqi));
      expect(hasMaskAlert(healthyRes)).toBe(aqi >= 151);

      for (const profile of sensitiveProfiles) {
        const sensitiveRes = applyUrgencyRules(SAMPLE_RESPONSE, profile, makeAqi(aqi));
        expect(hasMaskAlert(sensitiveRes)).toBe(aqi >= 101);
      }
    }
  });

  it('lists all vulnerable groups in alert audience and tailors context rules by commute/home', () => {
    const allSensitive: UserProfile = {
      ...HEALTHY_HOUSE,
      hasChildren: true,
      hasElderly: true,
      hasRespiratoryCondition: true,
    };
    const combined = applyUrgencyRules(SAMPLE_RESPONSE, allSensitive, makeAqi(201));
    expect(combined.recommendations[0]?.action).toContain(
      SEVERE_ALERT_TEMPLATE.AUDIENCE_RESPIRATORY,
    );
    expect(combined.recommendations[0]?.action).toContain(SEVERE_ALERT_TEMPLATE.AUDIENCE_CHILDREN);
    expect(combined.recommendations[0]?.action).toContain(SEVERE_ALERT_TEMPLATE.AUDIENCE_ELDERLY);
    expect(combined.recommendations[0]?.urgency).toBe(UrgencyLevel.CRITICAL);

    const aptRes = applyUrgencyRules(
      SAMPLE_RESPONSE,
      { ...HEALTHY_HOUSE, homeType: HomeType.SHARED_HOUSING },
      makeAqi(100),
    );
    expect(
      aptRes.recommendations.some((r) => r.title === CONTEXT_RULE_TEMPLATES.COMPACT_HOUSING.title),
    ).toBe(true);

    const moderateRes = applyUrgencyRules(SAMPLE_RESPONSE, HEALTHY_HOUSE, makeAqi(51));
    const alert = moderateRes.recommendations.find(
      (r) => r.category === RecommendationCategory.HEALTH_ALERT,
    );
    expect(alert?.urgency).toBe(UrgencyLevel.HIGH);
  });
});
