import { afterEach, describe, expect, it, vi } from 'vitest';
import { estimateGeminiInputTokens, GeminiRateLimiter } from '../utils/rateLimiter';

describe('GeminiRateLimiter', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('estimates input tokens from prompt length', () => {
    expect(estimateGeminiInputTokens('1234567')).toBe(3);
  });

  it('waits for the oldest request to expire at the RPM limit', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1000));
    const limiter = new GeminiRateLimiter({
      maxRequestsPerMinute: 1,
      maxTokensPerMinute: 100,
      minDelayMs: 0,
      now: () => Date.now(),
    });

    await limiter.acquire(10);
    let acquired = false;
    const nextRequest = limiter.acquire(10).then(() => {
      acquired = true;
    });

    await vi.advanceTimersByTimeAsync(60_499);
    expect(acquired).toBe(false);
    await vi.advanceTimersByTimeAsync(1001);
    await nextRequest;
    expect(acquired).toBe(true);
  });

  it('updates the sliding-window token count with actual usage', async () => {
    let now = 10_000;
    const limiter = new GeminiRateLimiter({
      maxRequestsPerMinute: 12,
      maxTokensPerMinute: 200_000,
      minDelayMs: 0,
      now: () => now,
    });
    const reservation = await limiter.acquire(100);

    limiter.recordActualTokens(reservation, 145);
    expect(limiter.getSnapshot().tokens).toBe(145);

    now += 60_001;
    expect(limiter.getSnapshot().requests).toBe(0);
    expect(limiter.getSnapshot().tokens).toBe(0);
  });

  it('rejects a request whose estimate exceeds the configured TPM limit', async () => {
    const limiter = new GeminiRateLimiter({
      maxRequestsPerMinute: 12,
      maxTokensPerMinute: 20,
      minDelayMs: 0,
    });

    await expect(limiter.acquire(21)).rejects.toThrow(/exceeding the configured TPM limit/);
  });

  it('cancels a pacing wait immediately when the signal is aborted', async () => {
    vi.useFakeTimers();
    const limiter = new GeminiRateLimiter({
      maxRequestsPerMinute: 1,
      maxTokensPerMinute: 100,
      minDelayMs: 0,
    });
    await limiter.acquire(10);

    const controller = new AbortController();
    const waiting = limiter.acquire(10, controller.signal);
    controller.abort();

    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  });
});
