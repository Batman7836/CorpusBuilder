export interface RateLimitEntry {
  timestamp: number;
  tokens: number;
  id: number;
}

export interface RateLimitSnapshot {
  requests: number;
  tokens: number;
  maxRequestsPerMinute: number;
  maxTokensPerMinute: number;
  waitMs: number;
}

export interface GeminiRateLimiterOptions {
  maxRequestsPerMinute: number;
  maxTokensPerMinute: number;
  minDelayMs: number;
  now?: () => number;
}

export function estimateGeminiInputTokens(promptText: string): number {
  return Math.ceil(promptText.length / 3);
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class GeminiRateLimiter {
  private readonly entries: RateLimitEntry[] = [];
  private lastRequestStartedAt = Number.NEGATIVE_INFINITY;
  private nextId = 1;
  private readonly now: () => number;
  private readonly maxRequestsPerMinute: number;
  private readonly maxTokensPerMinute: number;
  private readonly minDelayMs: number;

  constructor(options: GeminiRateLimiterOptions) {
    this.maxRequestsPerMinute = Math.max(1, Math.floor(options.maxRequestsPerMinute));
    this.maxTokensPerMinute = Math.max(1, Math.floor(options.maxTokensPerMinute));
    this.minDelayMs = Math.max(0, options.minDelayMs);
    this.now = options.now ?? Date.now;
  }

  getSnapshot(): RateLimitSnapshot {
    this.prune();
    return {
      requests: this.entries.length,
      tokens: this.entries.reduce((sum, entry) => sum + entry.tokens, 0),
      maxRequestsPerMinute: this.maxRequestsPerMinute,
      maxTokensPerMinute: this.maxTokensPerMinute,
      waitMs: 0,
    };
  }

  async acquire(
    estimatedTokens: number,
    signal?: AbortSignal,
    onWaiting?: (snapshot: RateLimitSnapshot) => void
  ): Promise<number> {
    const tokenEstimate = Math.max(0, Math.ceil(estimatedTokens));
    if (tokenEstimate > this.maxTokensPerMinute) {
      throw new Error(
        `This chunk is estimated at ${tokenEstimate.toLocaleString()} input tokens, exceeding the configured TPM limit of ${this.maxTokensPerMinute.toLocaleString()}. Increase the TPM limit or reduce the chunk size.`
      );
    }

    while (true) {
      if (signal?.aborted) throw abortError();
      this.prune();
      const waitMs = this.calculateWaitMs(tokenEstimate);

      if (waitMs <= 0) {
        const timestamp = this.now();
        const id = this.nextId++;
        this.entries.push({ id, timestamp, tokens: tokenEstimate });
        this.lastRequestStartedAt = timestamp;
        return id;
      }

      onWaiting?.({
        ...this.getSnapshot(),
        waitMs,
      });
      await sleep(Math.min(waitMs, 1000), signal);
    }
  }

  recordActualTokens(id: number, actualTokens: number | undefined): void {
    if (actualTokens === undefined || !Number.isFinite(actualTokens) || actualTokens < 0) return;
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (entry) {
      entry.tokens = Math.ceil(actualTokens);
    }
  }

  private calculateWaitMs(estimatedTokens: number): number {
    if (this.entries.length === 0) {
      return Math.max(0, this.lastRequestStartedAt + this.minDelayMs - this.now());
    }

    const currentTime = this.now();
    let rpmWait = 0;
    if (this.entries.length >= this.maxRequestsPerMinute) {
      rpmWait = Math.max(0, this.entries[0].timestamp + 60_000 + 500 - currentTime);
    }

    const recentTokenTotal = this.entries.reduce((sum, entry) => sum + entry.tokens, 0);
    let tpmWait = 0;
    if (recentTokenTotal + estimatedTokens > this.maxTokensPerMinute) {
      let tokensAfterExpiry = recentTokenTotal;
      let enoughTokensExpireAt: number | undefined;
      for (const entry of this.entries) {
        tokensAfterExpiry -= entry.tokens;
        if (tokensAfterExpiry + estimatedTokens <= this.maxTokensPerMinute) {
          enoughTokensExpireAt = entry.timestamp;
          break;
        }
      }
      if (enoughTokensExpireAt === undefined) {
        enoughTokensExpireAt = this.entries[this.entries.length - 1].timestamp;
      }
      tpmWait = Math.max(0, enoughTokensExpireAt + 60_000 + 500 - currentTime);
    }

    const minDelayWait = Math.max(
      0,
      this.lastRequestStartedAt + this.minDelayMs - currentTime
    );
    return Math.max(rpmWait, tpmWait, minDelayWait);
  }

  private prune(): void {
    const cutoff = this.now() - 60_000;
    while (this.entries.length > 0 && this.entries[0].timestamp < cutoff) {
      this.entries.shift();
    }
  }
}
