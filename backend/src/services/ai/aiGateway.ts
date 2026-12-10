import {
  AiServiceError,
  sanitizeAiErrorMessage,
  type AiGenerateRequest,
  type AiGenerateResponse,
  type AiProvider,
  type AiProviderId,
  type AiProviderStatus,
} from './types.ts';

export interface AiGatewayOptions {
  providers: AiProvider[];
  primaryProvider: AiProviderId;
  fallbackModels?: Partial<Record<AiProviderId, string[]>>;
  timeoutMs?: number;
  maxRetriesPerTarget?: number;
  retryBaseDelayMs?: number;
  rateLimitMaxRequests?: number;
  rateLimitWindowMs?: number;
}

interface RouteTarget {
  provider: AiProvider;
  model: string;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        new AiServiceError({
          code: 'ABORTED',
          publicMessage: 'Request was cancelled.',
          statusCode: 499,
          retryable: false,
        }),
      );
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new AiServiceError({
          code: 'ABORTED',
          publicMessage: 'Request was cancelled.',
          statusCode: 499,
          retryable: false,
        }),
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createCombinedSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => {
    controller.abort();
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

export class AiGateway {
  private readonly providerMap = new Map<AiProviderId, AiProvider>();
  private readonly primaryProvider: AiProviderId;
  private readonly fallbackModels: Partial<Record<AiProviderId, string[]>>;
  private readonly timeoutMs: number;
  private readonly maxRetriesPerTarget: number;
  private readonly retryBaseDelayMs: number;
  private readonly rateLimitMaxRequests: number;
  private readonly rateLimitWindowMs: number;
  private readonly userWindows = new Map<string, number[]>();

  constructor(options: AiGatewayOptions) {
    for (const provider of options.providers) {
      this.providerMap.set(provider.id, provider);
    }
    this.primaryProvider = options.primaryProvider;
    this.fallbackModels = options.fallbackModels || {};
    this.timeoutMs = Math.max(2_000, Math.min(options.timeoutMs ?? 30_000, 120_000));
    this.maxRetriesPerTarget = Math.max(0, Math.min(options.maxRetriesPerTarget ?? 1, 3));
    this.retryBaseDelayMs = Math.max(10, options.retryBaseDelayMs ?? 350);
    this.rateLimitMaxRequests = Math.max(1, options.rateLimitMaxRequests ?? 30);
    this.rateLimitWindowMs = Math.max(1_000, options.rateLimitWindowMs ?? 5 * 60 * 1000);
  }

  getStatus(): {
    ready: boolean;
    primaryProvider: AiProviderId;
    activeProvider: AiProviderId | null;
    providers: AiProviderStatus[];
  } {
    const statuses = Array.from(this.providerMap.values()).map((p) => p.getStatus());
    const ordered = this.getOrderedConfiguredProviders({});
    return {
      ready: ordered.length > 0,
      primaryProvider: this.primaryProvider,
      activeProvider: ordered[0]?.id ?? null,
      providers: statuses,
    };
  }

  checkUserRateLimit(uid: string): { ok: true; remaining: number } | { ok: false; retryAfterSeconds: number } {
    const now = Date.now();
    const cutoff = now - this.rateLimitWindowMs;
    const recent = (this.userWindows.get(uid) || []).filter((ts) => ts > cutoff);

    if (recent.length >= this.rateLimitMaxRequests) {
      const oldest = recent[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.rateLimitWindowMs - now) / 1000));
      this.userWindows.set(uid, recent);
      return { ok: false, retryAfterSeconds };
    }

    recent.push(now);
    this.userWindows.set(uid, recent);
    return { ok: true, remaining: Math.max(0, this.rateLimitMaxRequests - recent.length) };
  }

  resetRateLimitsForTest(): void {
    this.userWindows.clear();
  }

  private getOrderedConfiguredProviders(requirements: {
    requireVision?: boolean;
    requireTools?: boolean;
    preferredProvider?: AiProviderId;
  }): AiProvider[] {
    const firstId = requirements.preferredProvider || this.primaryProvider;
    const orderedIds: AiProviderId[] = [
      firstId,
      ...Array.from(this.providerMap.keys()).filter((id) => id !== firstId),
    ];

    const eligible: AiProvider[] = [];
    for (const id of orderedIds) {
      const provider = this.providerMap.get(id);
      if (!provider || !provider.isConfigured()) continue;
      if (requirements.requireVision && !provider.supportsVision()) continue;
      if (requirements.requireTools && !provider.supportsTools()) continue;
      eligible.push(provider);
    }
    return eligible;
  }

  private buildRouteTargets(
    request: AiGenerateRequest,
    preferredProvider?: AiProviderId,
  ): RouteTarget[] {
    const providers = this.getOrderedConfiguredProviders({
      requireVision: Boolean(request.inlineImage),
      requireTools: Boolean(request.tools && request.tools.length > 0),
      preferredProvider,
    });

    const targets: RouteTarget[] = [];
    for (const provider of providers) {
      const candidateModels = [
        request.model || provider.getDefaultModel(),
        ...(this.fallbackModels[provider.id] || []),
      ].filter((m, idx, arr) => Boolean(m && m.trim()) && arr.indexOf(m) === idx);

      for (const model of candidateModels) {
        targets.push({ provider, model });
      }
    }
    return targets;
  }

  async generate(
    request: AiGenerateRequest,
    options?: { preferredProvider?: AiProviderId },
  ): Promise<AiGenerateResponse> {
    const targets = this.buildRouteTargets(request, options?.preferredProvider);
    if (targets.length === 0) {
      throw new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage:
          'Agnes AI is not configured on the server. Set AGNES_API_KEY to enable Agnes AI.',
        statusCode: 503,
        retryable: false,
      });
    }

    let lastError: AiServiceError | null = null;

    for (const target of targets) {
      for (let attempt = 0; attempt <= this.maxRetriesPerTarget; attempt += 1) {
        const combined = createCombinedSignal(this.timeoutMs, request.signal);
        try {
          const response = await target.provider.generate({
            ...request,
            model: target.model,
            signal: combined.signal,
          });
          combined.cleanup();
          return response;
        } catch (err) {
          const timedOut = combined.didTimeout();
          combined.cleanup();

          const mapped = this.normalizeAttemptError(err, timedOut, request.signal, target.provider.id);
          lastError = mapped;

          // Never retry or fall back if the user explicitly cancelled the request
          if (mapped.code === 'ABORTED') {
            throw mapped;
          }

          if (mapped.retryable && attempt < this.maxRetriesPerTarget) {
            const delayMs = this.retryBaseDelayMs * Math.pow(2, attempt);
            await sleep(delayMs, request.signal);
            continue;
          }

          // Move to next fallback model/provider on retryable or provider-level failure
          if (mapped.retryable || mapped.code === 'UPSTREAM_ERROR' || mapped.code === 'PROVIDER_NOT_CONFIGURED') {
            break;
          }

          throw mapped;
        }
      }
    }

    throw (
      lastError ||
      new AiServiceError({
        code: 'UPSTREAM_ERROR',
        publicMessage: 'Agnes AI could not generate a response right now.',
        statusCode: 502,
        retryable: true,
      })
    );
  }

  async *generateStream(
    request: AiGenerateRequest,
    options?: { preferredProvider?: AiProviderId },
  ): AsyncGenerator<string, { model: string; provider: AiProviderId }, void> {
    const targets = this.buildRouteTargets(request, options?.preferredProvider);
    if (targets.length === 0) {
      throw new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage:
          'Agnes AI is not configured on the server. Set AGNES_API_KEY to enable Agnes AI.',
        statusCode: 503,
        retryable: false,
      });
    }

    let lastError: AiServiceError | null = null;

    for (const target of targets) {
      let emittedAnyChunk = false;
      const combined = createCombinedSignal(this.timeoutMs, request.signal);
      try {
        const stream = target.provider.generateStream({
          ...request,
          model: target.model,
          signal: combined.signal,
        });

        while (true) {
          const step = await stream.next();
          if (step.done) {
            combined.cleanup();
            return {
              model: step.value?.model || target.model,
              provider: target.provider.id,
            };
          }
          if (step.value) {
            emittedAnyChunk = true;
            yield step.value;
          }
        }
      } catch (err) {
        const timedOut = combined.didTimeout();
        combined.cleanup();

        const mapped = this.normalizeAttemptError(err, timedOut, request.signal, target.provider.id);
        lastError = mapped;

        // If chunks were already streamed to the user or user cancelled, do not silently restart with another provider
        if (emittedAnyChunk || mapped.code === 'ABORTED') {
          throw mapped;
        }

        // Otherwise fall back cleanly to next target
        if (mapped.retryable || mapped.code === 'UPSTREAM_ERROR' || mapped.code === 'PROVIDER_NOT_CONFIGURED') {
          continue;
        }
        throw mapped;
      }
    }

    throw (
      lastError ||
      new AiServiceError({
        code: 'UPSTREAM_ERROR',
        publicMessage: 'Agnes AI could not stream a response right now.',
        statusCode: 502,
        retryable: true,
      })
    );
  }

  private normalizeAttemptError(
    err: unknown,
    timedOut: boolean,
    callerSignal: AbortSignal | undefined,
    provider: AiProviderId,
  ): AiServiceError {
    if (timedOut) {
      return new AiServiceError({
        code: 'TIMEOUT',
        publicMessage: 'Agnes AI timed out while waiting for the model provider. Please try again.',
        statusCode: 504,
        retryable: true,
        provider,
        cause: err,
      });
    }
    if (callerSignal?.aborted) {
      return new AiServiceError({
        code: 'ABORTED',
        publicMessage: 'Request was cancelled.',
        statusCode: 499,
        retryable: false,
        provider,
        cause: err,
      });
    }
    if (err instanceof AiServiceError) {
      return err;
    }
    return new AiServiceError({
      code: 'UPSTREAM_ERROR',
      publicMessage: sanitizeAiErrorMessage(err),
      statusCode: 502,
      retryable: true,
      provider,
      cause: err,
    });
  }
}
