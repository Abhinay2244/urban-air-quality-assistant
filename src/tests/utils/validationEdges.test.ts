import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_PROFILE } from '@shared/constants/config.ts';
import { SAFE_FALLBACK_ASSISTANT_RESPONSE } from '@shared/constants/prompts.ts';
import { AqiCategoryId, RecommendationCategory } from '@shared/types/index.ts';
import { parseAndValidateAssistantResponse } from '@shared/utils/assistantParser.ts';
import {
  validateAqiData,
  validateCity,
  validateManualAqi,
  validateOptionalPm10,
  validateOptionalPm25,
  validateUserProfile,
} from '@shared/utils/validation.ts';

const VALID_AQI_BASE = {
  city: 'Delhi',
  country: 'India',
  provider: 'waqi',
  aqi: 210,
  pm25: 150,
  pm10: 210,
  no2: 40,
  o3: 25,
  category: AqiCategoryId.VERY_UNHEALTHY,
  updatedAt: '2026-11-18T08:00:00Z',
};

describe('validator edge cases: ranges, NaN, Infinity, oversized text, HTML, control chars', () => {
  it('sanitizes HTML/script/style/control chars and truncates oversized cities', () => {
    const htmlCity = validateCity(
      '<script>evil()</script><style>body{}</style><b>Jaipur</b>\u0000\u001F',
    );
    expect(htmlCity.isValid).toBe(true);
    expect(htmlCity.value).toBe('Jaipur');

    const oversized = validateCity('K'.repeat(120));
    expect(oversized.isValid).toBe(true);
    expect(oversized.value).toHaveLength(80);
    expect(validateCity(' \u0007\u007F ').isValid).toBe(false);
  });

  it('rejects missing, wrong-type, and control-only profiles while sanitizing valid ones', () => {
    expect(validateUserProfile(null).isValid).toBe(false);
    expect(validateUserProfile(undefined).isValid).toBe(false);
    expect(validateUserProfile({ ...DEFAULT_USER_PROFILE, city: 123 }).isValid).toBe(false);
    expect(validateUserProfile({ ...DEFAULT_USER_PROFILE, city: ' \u0001 ' }).isValid).toBe(false);
    expect(validateUserProfile({ ...DEFAULT_USER_PROFILE, hasElderly: 'no' }).isValid).toBe(false);

    const sanitized = validateUserProfile({
      ...DEFAULT_USER_PROFILE,
      city: '<img src=x onerror=alert(1)>Lucknow\u007F',
    });
    expect(sanitized.isValid).toBe(true);
    expect(sanitized.value.city).toBe('Lucknow');
  });

  it('enforces bounds on manual AQI (0-500), PM2.5 (0-1000), and PM10 (0-2000)', () => {
    expect(validateManualAqi(0)).toMatchObject({ isValid: true, value: 0 });
    expect(validateManualAqi(500)).toMatchObject({ isValid: true, value: 500 });
    for (const bad of [
      '',
      ' ',
      -1,
      501,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      'abc',
    ]) {
      expect(validateManualAqi(bad).isValid).toBe(false);
    }

    expect(validateOptionalPm25(undefined)).toEqual({ isValid: true, value: undefined });
    expect(validateOptionalPm25('0')).toEqual({ isValid: true, value: 0 });
    expect(validateOptionalPm25('1000')).toEqual({ isValid: true, value: 1000 });
    expect(validateOptionalPm25(-0.1).isValid).toBe(false);
    expect(validateOptionalPm25(1001).isValid).toBe(false);
    expect(validateOptionalPm25(Number.POSITIVE_INFINITY).isValid).toBe(false);

    expect(validateOptionalPm10('2000')).toEqual({ isValid: true, value: 2000 });
    expect(validateOptionalPm10(-1).isValid).toBe(false);
    expect(validateOptionalPm10(2001).isValid).toBe(false);
    expect(validateOptionalPm10(Number.NaN).isValid).toBe(false);
  });

  it('rejects malformed, wrong-type, negative, NaN, and Infinity values in validateAqiData', () => {
    expect(validateAqiData(VALID_AQI_BASE)).toBe(true);
    for (const bad of [
      null,
      'string',
      { ...VALID_AQI_BASE, city: '<script>x</script>' },
      { ...VALID_AQI_BASE, aqi: -5 },
      { ...VALID_AQI_BASE, aqi: Number.POSITIVE_INFINITY },
      { ...VALID_AQI_BASE, pm25: Number.NaN },
      { ...VALID_AQI_BASE, pm10: -1 },
      { ...VALID_AQI_BASE, category: 'UNKNOWN' },
      { ...VALID_AQI_BASE, provider: 'custom' },
      { ...VALID_AQI_BASE, hourlyPm25: [{ time: '', pm25: 10 }] },
    ]) {
      expect(validateAqiData(bad)).toBe(false);
    }
  });

  it('sanitizes HTML/oversized strings in parsed model output and falls back on hostile shapes', () => {
    const hostile = JSON.stringify({
      summary: `<script>steal()</script>${'S'.repeat(500)}`,
      priorityGuidance: '<style>body{display:none}</style>Stay inside.\u0000',
      recommendations: [
        {
          title: '<b>Seal Windows</b>',
          category: 'INVALID_CATEGORY',
          action: `<img src=x onerror=alert(1)>${'A'.repeat(450)}`,
          impactExplanation: '<svg onload=alert(1)>Cuts smoke ingress.\u001F',
          estimatedPM25Reduction: Number.POSITIVE_INFINITY,
        },
      ],
    });
    const parsed = parseAndValidateAssistantResponse(hostile);
    expect(parsed.isFallback).toBe(false);
    expect(parsed.summary).not.toContain('<script>');
    expect(parsed.summary.length).toBeLessThanOrEqual(400);
    expect(parsed.priorityGuidance).toBe('Stay inside.');
    expect(parsed.recommendations[0]?.category).toBe(RecommendationCategory.DAILY_ROUTINE);
    expect(parsed.recommendations[0]?.action.length).toBeLessThanOrEqual(350);
    expect(parsed.recommendations[0]?.estimatedPM25Reduction).toBe(0);

    expect(parseAndValidateAssistantResponse('[]')).toEqual(SAFE_FALLBACK_ASSISTANT_RESPONSE);
    expect(
      parseAndValidateAssistantResponse(JSON.stringify({ summary: '', recommendations: [] })),
    ).toEqual(SAFE_FALLBACK_ASSISTANT_RESPONSE);
  });
});
