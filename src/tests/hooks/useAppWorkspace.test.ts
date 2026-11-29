import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_USER_PROFILE, PROFILE_OPTIONS } from '@shared/constants/config.ts';
import * as assistantRunner from '../../hooks/assistantRunner.ts';
import { useAppWorkspace } from '../../hooks/useAppWorkspace.ts';
import {
  MOCK_AQI_FIXTURE,
  MOCK_ASSISTANT_RESPONSE_FIXTURE,
} from '../fixtures/assistantFixtures.ts';

const SAMPLE_PROFILE = {
  ...DEFAULT_USER_PROFILE,
  city: 'Patna',
  familyType: PROFILE_OPTIONS.FAMILY_TYPES[2].value,
};

describe('useAppWorkspace coordinate, sample, manual, and error branches', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes selected coordinates until city edits, handles samples/manual AQI, and dismisses errors', () => {
    const execSpy = vi
      .spyOn(assistantRunner, 'executeAssistantRequest')
      .mockImplementation((req, _signal, onAqiResolved) => {
        onAqiResolved(MOCK_AQI_FIXTURE);
        return Promise.resolve({
          response: MOCK_ASSISTANT_RESPONSE_FIXTURE,
          markAqiUnavailable: req.mode === 'manual',
        });
      });

    const { result } = renderHook(() => useAppWorkspace());

    act(() => {
      result.current.handleSelectCityResult({
        name: 'Delhi',
        admin1: 'Delhi',
        country: 'India',
        countryCode: 'IN',
        latitude: 28.61,
        longitude: 77.21,
      });
    });

    act(() => {
      result.current.handleSubmit();
    });
    expect(execSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      mode: 'live',
      coordinates: { latitude: 28.61, longitude: 77.21 },
    });

    act(() => {
      result.current.handleFieldChange('city', 'Pune');
    });
    act(() => {
      result.current.handleSubmit();
    });
    const afterEditReq = execSpy.mock.calls.at(-1)?.[0];
    expect(afterEditReq).toMatchObject({ mode: 'live', profile: { city: 'Pune' } });
    if (afterEditReq && 'coordinates' in afterEditReq) {
      expect(afterEditReq.coordinates).toBeUndefined();
    }

    act(() => {
      result.current.handleSelectSample(SAMPLE_PROFILE);
    });
    expect(result.current.profile.city).toBe('Patna');

    act(() => {
      result.current.handleManualAqiSubmit(195, 110, 180);
    });
    expect(execSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      mode: 'manual',
      aqi: 195,
      pm25: 110,
      pm10: 180,
    });

    act(() => {
      result.current.handleFieldChange('city', '');
    });
    act(() => {
      result.current.handleSubmit();
    });
    expect(result.current.activeError).not.toBeNull();

    act(() => {
      result.current.handleDismissError();
    });
    expect(result.current.activeError).toBeNull();
  });
});
