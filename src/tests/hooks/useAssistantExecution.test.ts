import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_USER_PROFILE } from '@shared/constants/config.ts';
import * as assistantRunner from '../../hooks/assistantRunner.ts';
import { useAssistantExecution } from '../../hooks/useAssistantExecution.ts';

function createDeps(): Parameters<typeof useAssistantExecution>[0] {
  return {
    setAqiData: vi.fn(),
    setAssistantResponse: vi.fn(),
    setIsLoading: vi.fn(),
    setIsAqiUnavailable: vi.fn(),
    setShowCooldownNotice: vi.fn(),
    setError: vi.fn(),
    startCooldown: vi.fn(),
    resetCooldown: vi.fn(),
  };
}

describe('useAssistantExecution retry, error capture, and unmount cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores retry before any request, surfaces thrown errors, and aborts on unmount', async () => {
    const deps = createDeps();
    const { result, unmount } = renderHook(() => useAssistantExecution(deps));

    await act(async () => {
      await result.current.retryLastRequest();
    });
    expect(deps.resetCooldown).not.toHaveBeenCalled();

    vi.spyOn(assistantRunner, 'executeAssistantRequest').mockRejectedValueOnce(
      new Error('Unexpected crash'),
    );
    await act(async () => {
      await result.current.runRequest({ mode: 'live', profile: DEFAULT_USER_PROFILE });
    });
    expect(deps.setError).toHaveBeenCalled();

    let capturedSignal: AbortSignal | undefined;
    vi.spyOn(assistantRunner, 'executeAssistantRequest').mockImplementationOnce((_req, signal) => {
      capturedSignal = signal;
      return new Promise(() => undefined);
    });

    act(() => {
      void result.current.runRequest({ mode: 'live', profile: DEFAULT_USER_PROFILE });
    });
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});
