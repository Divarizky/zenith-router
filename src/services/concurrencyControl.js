/**
 * Standalone per-provider concurrency control.
 *
 * Combines a bounded concurrency limiter, a bounded FIFO wait queue with
 * queue timeouts, AbortSignal cancellation (queued and running tasks), a
 * shared cooldown registry (Retry-After aware), and a per-provider retry
 * budget that prevents retry storms.
 */

import { ERROR_CLASSES, classifyError, parseRetryAfterMs } from './errorClassifier.js';

export const CONCURRENCY_ERROR_CODES = Object.freeze({
  QUEUE_FULL: 'queue_full',
  QUEUE_TIMEOUT: 'queue_timeout',
  COOLDOWN: 'cooldown',
  RETRY_BUDGET_EXCEEDED: 'retry_budget_exceeded',
  DEADLINE_EXCEEDED: 'deadline_exceeded',
  ABORTED: 'aborted',
  INVALID_ARGUMENT: 'invalid_argument',
});

export class ConcurrencyControlError extends Error {
  /**
   * @param {string} code One of CONCURRENCY_ERROR_CODES.
   * @param {string} message Human-readable message.
   * @param {object} [details] Additional structured fields (provider, cooldownUntil, retryAfterMs, cause, ...).
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConcurrencyControlError';
    this.code = code;
    if (details && typeof details === 'object') {
      for (const [key, value] of Object.entries(details)) {
        if (key !== 'message' && key !== 'name' && key !== 'code' && value !== undefined) {
          this[key] = value;
        }
      }
    }
  }
}

function assertNonNegativeFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      `${label} must be a non-negative finite number`,
      { field: label, value },
    );
  }
}

function assertPositiveInteger(value, label) {
  if (!Number.isInteger(value) || value < 1) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      `${label} must be a positive integer`,
      { field: label, value },
    );
  }
}

function defaultAbortReason() {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function abortError(provider, signal) {
  const reason = signal?.reason ?? defaultAbortReason();
  return new ConcurrencyControlError(
    CONCURRENCY_ERROR_CODES.ABORTED,
    `Acquisition for provider "${provider}" was aborted`,
    { provider, cause: reason },
  );
}

function normalizeProvider(provider) {
  if (provider === null || provider === undefined) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      'provider is required',
      { field: 'provider' },
    );
  }
  const normalized = String(provider).trim();
  if (!normalized) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      'provider must be a non-empty string',
      { field: 'provider' },
    );
  }
  return normalized;
}

function normalizeRetryBudget(input, base) {
  const fallback = base ?? { maxRetries: 3, windowMs: 60_000 };
  let next = { ...fallback };
  if (typeof input === 'number') {
    next.maxRetries = input;
  } else if (input && typeof input === 'object') {
    next = {
      maxRetries: input.maxRetries ?? input.limit ?? next.maxRetries,
      windowMs: input.windowMs ?? input.window ?? next.windowMs,
    };
  }
  if (!Number.isInteger(next.maxRetries) || next.maxRetries < 0) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      'retryBudget.maxRetries must be a non-negative integer',
      { field: 'retryBudget.maxRetries', value: next.maxRetries },
    );
  }
  if (typeof next.windowMs !== 'number' || !Number.isFinite(next.windowMs) || next.windowMs <= 0) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      'retryBudget.windowMs must be a positive finite number',
      { field: 'retryBudget.windowMs', value: next.windowMs },
    );
  }
  return next;
}

export const DEFAULT_PROVIDER_CONFIG = Object.freeze({
  maxConcurrency: 4,
  maxQueue: 16,
  queueTimeoutMs: 30_000,
  cooldownMs: 30_000,
  retryBudget: Object.freeze({ maxRetries: 3, windowMs: 60_000 }),
});

function normalizeProviderConfig(input, base = DEFAULT_PROVIDER_CONFIG) {
  const source = input && typeof input === 'object' ? input : {};
  const next = {
    maxConcurrency: source.maxConcurrency ?? base.maxConcurrency,
    maxQueue: source.maxQueue ?? base.maxQueue,
    queueTimeoutMs: source.queueTimeoutMs ?? source.timeoutMs ?? base.queueTimeoutMs,
    cooldownMs: source.cooldownMs ?? source.defaultCooldownMs ?? base.cooldownMs,
    retryBudget: normalizeRetryBudget(source.retryBudget, base.retryBudget),
  };

  assertPositiveInteger(next.maxConcurrency, 'maxConcurrency');
  if (!Number.isInteger(next.maxQueue) || next.maxQueue < 0) {
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
      'maxQueue must be a non-negative integer',
      { field: 'maxQueue', value: next.maxQueue },
    );
  }
  assertNonNegativeFinite(next.queueTimeoutMs, 'queueTimeoutMs');
  assertNonNegativeFinite(next.cooldownMs, 'cooldownMs');
  return next;
}

function extractHeader(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') {
    const value = headers.get(name);
    if (value !== null && value !== undefined) return value;
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() === lower) return value;
  }
  return undefined;
}

function retryDelayFromError(error) {
  if (!error || typeof error !== 'object') return null;
  for (const candidate of [error.retryAfterMs, error.retry_after_ms, error.response?.retryAfterMs]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return Math.round(candidate);
    }
  }
  const rawCandidates = [
    error.retryAfter,
    error.retry_after,
    error.response?.retryAfter,
    extractHeader(error.headers, 'retry-after'),
    extractHeader(error.response?.headers, 'retry-after'),
    extractHeader(error.cause?.headers, 'retry-after'),
  ];
  for (const raw of rawCandidates) {
    if (raw === undefined || raw === null) continue;
    const parsed = parseRetryAfterMs(raw);
    if (parsed !== null) return parsed;
  }
  return null;
}

function deadlineError(provider, deadlineAt) {
  return new ConcurrencyControlError(
    CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED,
    `Retry deadline exceeded for provider "${provider}"`,
    { provider, deadlineAt },
  );
}

/**
 * Per-provider cooldown state. A registry can be shared between controllers so
 * every caller observes the same cooldown gate for a provider.
 */
export class CooldownRegistry {
  /**
   * @param {object} [options]
   * @param {() => number} [options.now] Clock source.
   */
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    /** @type {Map<string, { until: number, startedAt: number | null, accumulatedMs: number }>} */
    this.entries = new Map();
  }

  _currentNow(nowMs) {
    return typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : this.now();
  }

  _finalize(entry, nowMs) {
    if (entry.startedAt !== null && nowMs >= entry.until) {
      entry.accumulatedMs += Math.max(0, entry.until - entry.startedAt);
      entry.startedAt = null;
    }
  }

  /**
   * Set or extend a cooldown for a provider.
   *
   * @param {string} provider Provider identifier.
   * @param {number} durationMs Cooldown duration in milliseconds.
   * @param {number} [nowMs] Optional clock override.
   * @returns {{ active: boolean, untilMs: number, remainingMs: number, accumulatedActiveMs: number }}
   */
  setCooldown(provider, durationMs, nowMs) {
    const id = normalizeProvider(provider);
    assertNonNegativeFinite(durationMs, 'durationMs');
    const now = this._currentNow(nowMs);
    if (durationMs <= 0) return this.getInfo(id, now);
    return this.setCooldownUntil(id, now + durationMs, now);
  }

  /**
   * Set or extend a cooldown until an absolute timestamp.
   *
   * @param {string} provider Provider identifier.
   * @param {number} untilMs Absolute expiry timestamp in milliseconds.
   * @param {number} [nowMs] Optional clock override.
   * @returns {{ active: boolean, untilMs: number, remainingMs: number, accumulatedActiveMs: number }}
   */
  setCooldownUntil(provider, untilMs, nowMs) {
    const id = normalizeProvider(provider);
    if (typeof untilMs !== 'number' || !Number.isFinite(untilMs)) {
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
        'untilMs must be a finite number',
        { field: 'untilMs', value: untilMs },
      );
    }
    const now = this._currentNow(nowMs);
    if (untilMs <= now) return this.getInfo(id, now);

    let entry = this.entries.get(id);
    if (!entry) {
      entry = { until: 0, startedAt: null, accumulatedMs: 0 };
      this.entries.set(id, entry);
    }
    this._finalize(entry, now);
    if (entry.startedAt === null) {
      entry.startedAt = now;
      entry.until = untilMs;
    } else if (untilMs > entry.until) {
      entry.until = untilMs;
    }
    return this.getInfo(id, now);
  }

  /**
   * @param {string} provider Provider identifier.
   * @param {number} [nowMs] Optional clock override.
   * @returns {{ active: boolean, untilMs: number, remainingMs: number, accumulatedActiveMs: number }}
   */
  getInfo(provider, nowMs) {
    const id = normalizeProvider(provider);
    const now = this._currentNow(nowMs);
    const entry = this.entries.get(id);
    if (!entry) {
      return { active: false, untilMs: 0, remainingMs: 0, accumulatedActiveMs: 0 };
    }
    this._finalize(entry, now);
    const active = entry.startedAt !== null && entry.until > now;
    const activeMs = entry.accumulatedMs + (entry.startedAt !== null ? Math.max(0, now - entry.startedAt) : 0);
    return {
      active,
      untilMs: active ? entry.until : 0,
      remainingMs: active ? entry.until - now : 0,
      accumulatedActiveMs: activeMs,
    };
  }

  isActive(provider, nowMs) {
    return this.getInfo(provider, nowMs).active;
  }

  activeMs(provider, nowMs) {
    return this.getInfo(provider, nowMs).accumulatedActiveMs;
  }

  /**
   * Stop an active cooldown early while retaining accumulated active-time stats.
   */
  clearCooldown(provider, nowMs) {
    const id = normalizeProvider(provider);
    const now = this._currentNow(nowMs);
    const entry = this.entries.get(id);
    if (!entry) return;
    this._finalize(entry, now);
    if (entry.startedAt !== null) {
      entry.accumulatedMs += Math.max(0, now - entry.startedAt);
      entry.startedAt = null;
    }
    entry.until = 0;
  }

  reset(provider) {
    if (provider === undefined) {
      this.entries.clear();
      return;
    }
    this.entries.delete(normalizeProvider(provider));
  }
}

/** Process-wide registry used by controllers that do not pass their own. */
export const sharedCooldownRegistry = new CooldownRegistry();

export function resetSharedCooldownRegistry() {
  sharedCooldownRegistry.reset();
}

function createProviderState(config) {
  return {
    config,
    active: 0,
    queue: [],
    retry: {
      windowStartMs: null,
      used: 0,
    },
    stats: {
      rejected: 0,
      timedOut: 0,
      cancelled: 0,
      cooldownRejected: 0,
      retriesUsed: 0,
      acquired: 0,
      completed: 0,
    },
  };
}

function abortableDelay(delayMs, signal, provider) {
  if (!(delayMs > 0)) {
    if (signal?.aborted) return Promise.reject(abortError(provider, signal));
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(provider, signal));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(abortError(provider, signal));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Per-provider concurrency limiter with bounded queue, cooldown gate, and
 * retry budget.
 */
export class ConcurrencyControl {
  /**
   * @param {object} [options]
   * @param {object} [options.defaults] Default provider limits.
   * @param {Record<string, object>} [options.providers] Per-provider config overrides.
   * @param {CooldownRegistry} [options.cooldownRegistry] Shared cooldown registry.
   * @param {() => number} [options.now] Clock source.
   */
  constructor(options = {}) {
    const source = options && typeof options === 'object' ? options : {};
    this.now = typeof source.now === 'function' ? source.now : () => Date.now();
    this._topLevelDefaults = {};
    for (const key of ['maxConcurrency', 'maxQueue', 'queueTimeoutMs', 'timeoutMs', 'cooldownMs', 'retryBudget']) {
      if (source[key] !== undefined) this._topLevelDefaults[key] = source[key];
    }
    this.defaults = normalizeProviderConfig(
      { ...this._topLevelDefaults, ...(source.defaults || {}) },
      DEFAULT_PROVIDER_CONFIG,
    );
    this.cooldownRegistry =
      source.cooldownRegistry instanceof CooldownRegistry
        ? source.cooldownRegistry
        : sharedCooldownRegistry;
    /** @type {Map<string, ReturnType<typeof createProviderState>>} */
    this.providers = new Map();
    if (source.providers && typeof source.providers === 'object') {
      for (const [provider, config] of Object.entries(source.providers)) {
        this.configureProvider(provider, config);
      }
    }
  }

  _now() {
    return this.now();
  }

  _state(provider) {
    const id = normalizeProvider(provider);
    let state = this.providers.get(id);
    if (!state) {
      state = createProviderState(this.defaults);
      this.providers.set(id, state);
    }
    return { id, state };
  }

  /**
   * Update configuration for a provider. Existing state/queue is preserved.
   */
  configureProvider(provider, config = {}) {
    const id = normalizeProvider(provider);
    const base = this.providers.get(id)?.config ?? this.defaults;
    const normalized = normalizeProviderConfig(config, base);
    const existing = this.providers.get(id);
    if (existing) {
      existing.config = normalized;
    } else {
      this.providers.set(id, createProviderState(normalized));
    }
    return normalized;
  }

  getProviderConfig(provider) {
    const { state } = this._state(provider);
    return state.config;
  }

  _makeLease(id, state, signal) {
    const controller = new AbortController();
    let released = false;
    let onAbort = null;

    if (signal) {
      if (signal.aborted) {
        controller.abort(signal.reason ?? defaultAbortReason());
      } else {
        onAbort = () => controller.abort(signal.reason ?? defaultAbortReason());
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const release = () => {
      if (released) return;
      released = true;
      if (onAbort) {
        signal?.removeEventListener('abort', onAbort);
        onAbort = null;
      }
      state.stats.completed++;
      this._releaseSlot(id, state);
    };

    return {
      provider: id,
      signal: controller.signal,
      release,
      get released() {
        return released;
      },
    };
  }

  _releaseSlot(id, state) {
    if (state.active > 0) state.active--;
    while (state.queue.length > 0) {
      const waiter = state.queue.shift();
      if (waiter.settled) continue;
      waiter.settled = true;
      this._grantWaiter(id, state, waiter);
      break;
    }
  }

  _grantWaiter(id, state, waiter) {
    if (waiter.timer) clearTimeout(waiter.timer);
    if (waiter.onAbort) waiter.signal?.removeEventListener('abort', waiter.onAbort);

    state.active++;
    state.stats.acquired++;
    const lease = this._makeLease(id, state, waiter.signal);
    waiter.resolve(lease);
  }

  /**
   * Acquire a concurrency slot. Resolves with a lease containing a propagated
   * AbortSignal and an idempotent release() method.
   *
   * @param {string} provider Provider identifier.
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] Cancels queued waits and aborts the running lease signal.
   * @param {number} [options.queueTimeoutMs] Override queue wait timeout.
   * @returns {Promise<{ provider: string, signal: AbortSignal, release: () => void, readonly released: boolean }>}
   */
  async acquire(provider, options = {}) {
    const { id, state } = this._state(provider);
    const { config } = state;
    const signal = options.signal;
    const now = this._now();

    if (signal?.aborted) {
      state.stats.cancelled++;
      throw abortError(id, signal);
    }

    const cooldown = this.cooldownRegistry.getInfo(id, now);
    if (cooldown.active) {
      state.stats.cooldownRejected++;
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.COOLDOWN,
        `Provider "${id}" is cooling down for ${cooldown.remainingMs}ms`,
        {
          provider: id,
          cooldownUntil: cooldown.untilMs,
          retryAfterMs: cooldown.remainingMs,
        },
      );
    }

    if (state.active < config.maxConcurrency && state.queue.length === 0) {
      state.active++;
      state.stats.acquired++;
      return this._makeLease(id, state, signal);
    }

    if (state.queue.length >= config.maxQueue) {
      state.stats.rejected++;
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.QUEUE_FULL,
        `Wait queue for provider "${id}" is full (${config.maxQueue})`,
        {
          provider: id,
          maxQueue: config.maxQueue,
          active: state.active,
          queued: state.queue.length,
        },
      );
    }

    const requestedTimeout = options.queueTimeoutMs ?? options.timeoutMs;
    const timeoutMs = requestedTimeout === undefined ? config.queueTimeoutMs : requestedTimeout;
    assertNonNegativeFinite(timeoutMs, 'queueTimeoutMs');

    return new Promise((resolve, reject) => {
      const waiter = {
        signal,
        settled: false,
        timer: null,
        onAbort: null,
        resolve,
        reject,
      };
      state.queue.push(waiter);

      const removeWaiter = () => {
        const index = state.queue.indexOf(waiter);
        if (index !== -1) state.queue.splice(index, 1);
      };

      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        removeWaiter();
        if (waiter.onAbort) signal?.removeEventListener('abort', waiter.onAbort);
        state.stats.timedOut++;
        reject(
          new ConcurrencyControlError(
            CONCURRENCY_ERROR_CODES.QUEUE_TIMEOUT,
            `Queue wait timed out after ${timeoutMs}ms for provider "${id}"`,
            { provider: id, queueTimeoutMs: timeoutMs },
          ),
        );
      }, timeoutMs);

      if (signal) {
        waiter.onAbort = () => {
          if (waiter.settled) return;
          waiter.settled = true;
          if (waiter.timer) clearTimeout(waiter.timer);
          removeWaiter();
          state.stats.cancelled++;
          reject(abortError(id, signal));
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
    });
  }

  /**
   * Run a task under a concurrency slot. The task receives the provider, the
   * lease, and a propagated AbortSignal. The slot is always released.
   */
  async run(provider, task, options = {}) {
    if (typeof task !== 'function') {
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
        'task must be a function',
        { field: 'task' },
      );
    }
    const lease = await this.acquire(provider, options);
    try {
      const work = Promise.resolve().then(() =>
        task({ provider: lease.provider, signal: lease.signal, lease }),
      );
      if (!lease.signal) return await work;
      return await new Promise((resolve, reject) => {
        const onAbort = () => {
          lease.signal.removeEventListener('abort', onAbort);
          reject(lease.signal.reason ?? abortError(lease.provider, lease.signal));
        };
        if (lease.signal.aborted) {
          onAbort();
          return;
        }
        lease.signal.addEventListener('abort', onAbort, { once: true });
        work.then(
          (value) => {
            lease.signal.removeEventListener('abort', onAbort);
            resolve(value);
          },
          (error) => {
            lease.signal.removeEventListener('abort', onAbort);
            reject(error);
          },
        );
      });
    } finally {
      lease.release();
    }
  }

  /**
   * Apply a cooldown from an HTTP response or error, honoring Retry-After.
   * Returns null when the input does not indicate rate limiting or a
   * Retry-After delay.
   *
   * @param {string} provider Provider identifier.
   * @param {object} [input]
   * @param {number} [input.status] HTTP status code.
   * @param {Headers|Record<string, unknown>} [input.headers] Response headers.
   * @param {unknown} [input.error] Error or response-like object.
   * @param {string|number} [input.retryAfter] Raw Retry-After value (seconds or HTTP date).
   * @param {number} [input.retryAfterMs] Retry delay in milliseconds.
   * @param {number} [input.fallbackMs] Cooldown when 429 lacks Retry-After.
   * @returns {{ active: boolean, untilMs: number, remainingMs: number, accumulatedActiveMs: number } | null}
   */
  applyCooldown(provider, input = {}) {
    const { id, state } = this._state(provider);
    const now = this._now();
    const source = input && typeof input === 'object' ? input : {};
    const error = source.error;
    const headers =
      source.headers ??
      error?.headers ??
      (typeof error?.headers?.get === 'function' ? error.headers : undefined);

    const statusCandidates = [
      source.status,
      source.statusCode,
      typeof error === 'number' ? error : undefined,
      error?.status,
      error?.statusCode,
      error?.response?.status,
      error?.response?.statusCode,
    ];
    let status = null;
    for (const candidate of statusCandidates) {
      if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 100 && candidate <= 599) {
        status = candidate;
        break;
      }
    }

    let retryAfterMs = null;
    if (typeof source.retryAfterMs === 'number' && Number.isFinite(source.retryAfterMs) && source.retryAfterMs >= 0) {
      retryAfterMs = Math.round(source.retryAfterMs);
    }
    if (retryAfterMs === null) {
      const rawRetryAfter =
        source.retryAfter ??
        error?.retryAfter ??
        error?.retry_after ??
        extractHeader(headers, 'retry-after');
      const parsed = parseRetryAfterMs(rawRetryAfter, now);
      if (parsed !== null) retryAfterMs = parsed;
    }

    const classified = error !== undefined
      ? classifyError(error, status !== null ? { status } : {})
      : status !== null
        ? classifyError(status)
        : ERROR_CLASSES.UNKNOWN;
    const rateLimited = status === 429 || classified === ERROR_CLASSES.RATE_LIMIT;

    if (!rateLimited && retryAfterMs === null) return null;

    const fallbackMs = source.fallbackMs ?? source.cooldownMs ?? state.config.cooldownMs;
    assertNonNegativeFinite(fallbackMs, 'fallbackMs');
    const delayMs = retryAfterMs !== null ? retryAfterMs : fallbackMs;
    if (delayMs <= 0) return this.cooldownRegistry.getInfo(id, now);
    return this.cooldownRegistry.setCooldown(id, delayMs, now);
  }

  /** Alias for applyCooldown for response-shaped call sites. */
  recordRateLimit(provider, input = {}) {
    return this.applyCooldown(provider, input);
  }

  setCooldown(provider, durationMs) {
    const id = normalizeProvider(provider);
    return this.cooldownRegistry.setCooldown(id, durationMs, this._now());
  }

  setCooldownUntil(provider, untilMs) {
    const id = normalizeProvider(provider);
    return this.cooldownRegistry.setCooldownUntil(id, untilMs, this._now());
  }

  clearCooldown(provider) {
    const id = normalizeProvider(provider);
    this.cooldownRegistry.clearCooldown(id, this._now());
  }

  isInCooldown(provider) {
    const id = normalizeProvider(provider);
    return this.cooldownRegistry.isActive(id, this._now());
  }

  getCooldownRemainingMs(provider) {
    const id = normalizeProvider(provider);
    return this.cooldownRegistry.getInfo(id, this._now()).remainingMs;
  }

  getRetryBudget(provider) {
    const { state } = this._state(provider);
    const now = this._now();
    const { maxRetries, windowMs } = state.config.retryBudget;
    if (state.retry.windowStartMs !== null && now - state.retry.windowStartMs >= windowMs) {
      state.retry.windowStartMs = null;
      state.retry.used = 0;
    }
    const resetAtMs = state.retry.windowStartMs === null ? null : state.retry.windowStartMs + windowMs;
    return {
      maxRetries,
      used: state.retry.used,
      remaining: Math.max(0, maxRetries - state.retry.used),
      windowMs,
      resetAtMs,
    };
  }

  /**
   * Try to consume retry tokens for a provider. Returns false when the budget
   * for the current window is exhausted without consuming anything.
   */
  tryConsumeRetry(provider, count = 1) {
    if (!Number.isInteger(count) || count < 1) {
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
        'count must be a positive integer',
        { field: 'count', value: count },
      );
    }
    const { state } = this._state(provider);
    const budget = this.getRetryBudget(provider);
    if (count > budget.remaining) return false;
    if (state.retry.windowStartMs === null) {
      state.retry.windowStartMs = this._now();
    }
    state.retry.used += count;
    state.stats.retriesUsed += count;
    return true;
  }

  /** Consume retry tokens or throw RETRY_BUDGET_EXCEEDED. */
  consumeRetry(provider, count = 1) {
    const { id, state } = this._state(provider);
    if (this.tryConsumeRetry(id, count)) {
      return this.getRetryBudget(id);
    }
    const budget = this.getRetryBudget(id);
    throw new ConcurrencyControlError(
      CONCURRENCY_ERROR_CODES.RETRY_BUDGET_EXCEEDED,
      `Retry budget exhausted for provider "${id}" (${budget.maxRetries} per ${budget.windowMs}ms)`,
      {
        provider: id,
        retryBudget: budget,
        retryAfterMs: budget.resetAtMs === null ? 0 : Math.max(0, budget.resetAtMs - this._now()),
      },
    );
  }

  /**
   * Run a task with bounded retries gated by the provider retry budget.
   *
   * @param {string} provider Provider identifier.
   * @param {(context: object) => Promise<unknown>} task Task receiving { provider, signal, lease, attempt }.
   * @param {object} [options]
   * @param {number} [options.maxAttempts=3] Total attempts including the first.
   * @param {number|((error: unknown, attempt: number) => number)} [options.retryDelayMs=0]
   * @param {(error: unknown, attempt: number) => boolean} [options.shouldRetry]
   * @param {AbortSignal} [options.signal]
   * @param {number} [options.queueTimeoutMs]
   */
  async runWithRetry(provider, task, options = {}) {
    if (typeof task !== 'function') {
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
        'task must be a function',
        { field: 'task' },
      );
    }
    const { id } = this._state(provider);
    const maxAttempts = options.maxAttempts ?? 3;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new ConcurrencyControlError(
        CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT,
        'maxAttempts must be a positive integer',
        { field: 'maxAttempts', value: maxAttempts },
      );
    }
    const signal = options.signal;
    const timeoutInput = options.timeoutMs ?? options.deadlineMs ?? options.maxElapsedMs;
    let deadlineAt = null;
    if (typeof options.deadlineAt === 'number' && Number.isFinite(options.deadlineAt)) {
      deadlineAt = options.deadlineAt;
    } else if (timeoutInput !== undefined) {
      assertNonNegativeFinite(timeoutInput, 'timeoutMs');
      deadlineAt = this._now() + timeoutInput;
    }

    const retryController = new AbortController();
    let lastError = null;
    let deadlineTimer = null;
    const triggerDeadline = () => {
      if (retryController.signal.aborted || !retryController.signal) return;
      retryController.abort(deadlineError(id, deadlineAt));
    };
    if (signal) {
      if (signal.aborted) {
        retryController.abort(signal.reason ?? defaultAbortReason());
      } else {
        const onParentAbort = () => retryController.abort(signal.reason ?? defaultAbortReason());
        signal.addEventListener('abort', onParentAbort, { once: true });
        retryController._removeParentAbort = () => signal.removeEventListener('abort', onParentAbort);
      }
    }
    if (deadlineAt !== null) {
      const remainingMs = Math.max(0, deadlineAt - this._now());
      deadlineTimer = setTimeout(triggerDeadline, remainingMs);
    }
    const effectiveSignal = retryController.signal;
    const cleanup = () => {
      if (deadlineTimer) clearTimeout(deadlineTimer);
      retryController._removeParentAbort?.();
    };

    const timeoutErrorFor = (cause) => {
      const reason = effectiveSignal.reason;
      const error =
        reason instanceof ConcurrencyControlError && reason.code === CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED
          ? reason
          : deadlineError(id, deadlineAt);
      if (cause !== undefined && !error.cause) error.cause = cause;
      return error;
    };

    const shouldRetry =
      typeof options.shouldRetry === 'function'
        ? options.shouldRetry
        : (error) =>
            !(error instanceof ConcurrencyControlError) && !effectiveSignal?.aborted;

    let attempt = 0;
    try {
      while (true) {
        if (effectiveSignal.aborted) {
          const reason = effectiveSignal.reason;
          if (reason instanceof ConcurrencyControlError && reason.code === CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED) {
            if (lastError !== null && !reason.cause) reason.cause = lastError;
            throw reason;
          }
          throw reason instanceof Error ? reason : abortError(id, effectiveSignal);
        }
        if (deadlineAt !== null) {
          const remainingMs = deadlineAt - this._now();
          if (remainingMs <= 0) {
            throw timeoutErrorFor(lastError ?? undefined);
          }
        }
        attempt++;
        let queueTimeoutMs = options.queueTimeoutMs;
        if (deadlineAt !== null) {
          const remainingMs = Math.max(0, deadlineAt - this._now());
          queueTimeoutMs =
            queueTimeoutMs === undefined
              ? remainingMs
              : Math.min(queueTimeoutMs, remainingMs);
        }
        try {
          return await this.run(
            id,
            (context) => task({ ...context, attempt }),
            { signal: effectiveSignal, queueTimeoutMs },
          );
        } catch (error) {
          lastError = error;
          if (effectiveSignal.aborted) {
            const reason = effectiveSignal.reason;
            if (reason instanceof ConcurrencyControlError && reason.code === CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED) {
              throw timeoutErrorFor(error);
            }
            throw reason instanceof Error ? reason : error;
          }
          if (attempt >= maxAttempts || !shouldRetry(error, attempt)) {
            throw error;
          }
          const requestedDelay =
            typeof options.retryDelayMs === 'function'
              ? options.retryDelayMs(error, attempt)
              : (options.retryDelayMs ?? 0);
          assertNonNegativeFinite(requestedDelay, 'retryDelayMs');
          const hintedDelay = retryDelayFromError(error);
          const delayInput = hintedDelay !== null ? Math.max(requestedDelay, hintedDelay) : requestedDelay;
          if (deadlineAt !== null) {
            const remainingMs = deadlineAt - this._now();
            if (remainingMs <= 0 || delayInput >= remainingMs) {
              throw timeoutErrorFor(error);
            }
          }
          if (delayInput > 0) {
            try {
              await abortableDelay(delayInput, effectiveSignal, id);
            } catch (delayError) {
              if (effectiveSignal.aborted) {
                const reason = effectiveSignal.reason;
                if (reason instanceof ConcurrencyControlError && reason.code === CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED) {
                  throw timeoutErrorFor(error);
                }
              }
              throw delayError;
            }
          }
          if (effectiveSignal.aborted) {
            const reason = effectiveSignal.reason;
            if (reason instanceof ConcurrencyControlError && reason.code === CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED) {
              throw timeoutErrorFor(error);
            }
            throw abortError(id, effectiveSignal);
          }
          try {
            this.consumeRetry(id);
          } catch (budgetError) {
            if (budgetError instanceof ConcurrencyControlError) {
              budgetError.cause = error;
            }
            throw budgetError;
          }
        }
      }
    } finally {
      cleanup();
    }
  }

  /**
   * Snapshot limiter state and counters.
   *
   * @param {string} [provider] When provided, returns stats for that provider.
   * @returns {object} Provider stats, or { providers, totals } when omitted.
   */
  snapshot(provider) {
    const now = this._now();
    const build = (id, state) => {
      const cooldown = this.cooldownRegistry.getInfo(id, now);
      const retryBudget = this.getRetryBudget(id);
      return {
        provider: id,
        active: state.active,
        queued: state.queue.length,
        rejected: state.stats.rejected,
        timedOut: state.stats.timedOut,
        cancelled: state.stats.cancelled,
        cooldownActiveMs: cooldown.accumulatedActiveMs,
        retriesUsed: state.stats.retriesUsed,
        cooldownRejected: state.stats.cooldownRejected,
        acquired: state.stats.acquired,
        completed: state.stats.completed,
        maxConcurrency: state.config.maxConcurrency,
        maxQueue: state.config.maxQueue,
        queueTimeoutMs: state.config.queueTimeoutMs,
        cooldownActive: cooldown.active,
        cooldownUntilMs: cooldown.active ? cooldown.untilMs : null,
        cooldownRemainingMs: cooldown.remainingMs,
        retryBudget,
      };
    };

    if (provider !== undefined) {
      const { id, state } = this._state(provider);
      return build(id, state);
    }

    const providers = {};
    const totals = {
      active: 0,
      queued: 0,
      rejected: 0,
      timedOut: 0,
      cancelled: 0,
      cooldownActiveMs: 0,
      retriesUsed: 0,
    };
    for (const [id, state] of this.providers.entries()) {
      const entry = build(id, state);
      providers[id] = entry;
      totals.active += entry.active;
      totals.queued += entry.queued;
      totals.rejected += entry.rejected;
      totals.timedOut += entry.timedOut;
      totals.cancelled += entry.cancelled;
      totals.cooldownActiveMs += entry.cooldownActiveMs;
      totals.retriesUsed += entry.retriesUsed;
    }
    return { providers, totals };
  }

  stats(provider) {
    return this.snapshot(provider);
  }

  /**
   * Reset provider state and stats. Waiters are not force-resolved here; this
   * is intended for idle controllers and shared cooldown resets.
   */
  reset(provider) {
    if (provider === undefined) {
      for (const id of this.providers.keys()) {
        this.cooldownRegistry.reset(id);
      }
      this.providers.clear();
      return;
    }
    const id = normalizeProvider(provider);
    this.providers.delete(id);
    this.cooldownRegistry.reset(id);
  }
}

export const ConcurrencyLimiter = ConcurrencyControl;

export function createConcurrencyControl(options = {}) {
  return new ConcurrencyControl(options);
}

export default ConcurrencyControl;
