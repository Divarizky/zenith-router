import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CONCURRENCY_ERROR_CODES,
  ConcurrencyControl,
  ConcurrencyControlError,
  CooldownRegistry,
  createConcurrencyControl,
  resetSharedCooldownRegistry,
} from '../src/services/concurrencyControl.js';

function isControlError(code, extra = {}) {
  return (error) => {
    assert.ok(error instanceof ConcurrencyControlError);
    assert.equal(error.code, code);
    for (const [key, value] of Object.entries(extra)) {
      assert.deepEqual(error[key], value);
    }
    return true;
  };
}

describe('ConcurrencyControl concurrency and queueing', () => {
  it('enforces per-provider max concurrency and grants queued waiters on release', async () => {
    const limiter = new ConcurrencyControl({
      providers: { openai: { maxConcurrency: 2, maxQueue: 4 } },
    });

    const first = await limiter.acquire('openai');
    const second = await limiter.acquire('openai');
    assert.equal(limiter.snapshot('openai').active, 2);
    assert.equal(limiter.snapshot('openai').queued, 0);

    let thirdResolved = false;
    const thirdPromise = limiter.acquire('openai').then((lease) => {
      thirdResolved = true;
      return lease;
    });

    assert.equal(limiter.snapshot('openai').active, 2);
    assert.equal(limiter.snapshot('openai').queued, 1);
    assert.equal(thirdResolved, false);

    first.release();
    const third = await thirdPromise;
    assert.equal(thirdResolved, true);
    assert.equal(limiter.snapshot('openai').active, 2);
    assert.equal(limiter.snapshot('openai').queued, 0);

    second.release();
    third.release();
    assert.equal(limiter.snapshot('openai').active, 0);
    assert.equal(limiter.snapshot('openai').completed, 3);
  });

  it('keeps limits independent per provider', async () => {
    const limiter = new ConcurrencyControl({
      defaults: { maxConcurrency: 1, maxQueue: 0 },
    });

    const a = await limiter.acquire('provider-a');
    const b = await limiter.acquire('provider-b');
    assert.equal(limiter.snapshot('provider-a').active, 1);
    assert.equal(limiter.snapshot('provider-b').active, 1);
    await assert.rejects(limiter.acquire('provider-a'), isControlError(CONCURRENCY_ERROR_CODES.QUEUE_FULL));
    await assert.rejects(limiter.acquire('provider-b'), isControlError(CONCURRENCY_ERROR_CODES.QUEUE_FULL));

    a.release();
    b.release();
  });

  it('rejects explicitly when the bounded wait queue is full', async () => {
    const limiter = new ConcurrencyControl({
      providers: { anthropic: { maxConcurrency: 1, maxQueue: 1 } },
    });

    const active = await limiter.acquire('anthropic');
    const queuedPromise = limiter.acquire('anthropic');
    assert.equal(limiter.snapshot('anthropic').queued, 1);

    await assert.rejects(
      limiter.acquire('anthropic'),
      isControlError(CONCURRENCY_ERROR_CODES.QUEUE_FULL, { provider: 'anthropic', maxQueue: 1 }),
    );
    const snap = limiter.snapshot('anthropic');
    assert.equal(snap.rejected, 1);
    assert.equal(snap.active, 1);
    assert.equal(snap.queued, 1);

    active.release();
    const queued = await queuedPromise;
    queued.release();
    assert.equal(limiter.snapshot('anthropic').active, 0);
  });

  it('rejects immediately when maxQueue is zero', async () => {
    const limiter = new ConcurrencyControl({
      defaults: { maxConcurrency: 1, maxQueue: 0 },
    });
    const lease = await limiter.acquire('p');
    await assert.rejects(limiter.acquire('p'), isControlError(CONCURRENCY_ERROR_CODES.QUEUE_FULL));
    assert.equal(limiter.snapshot('p').rejected, 1);
    lease.release();
  });

  it('grants waiters in FIFO order and supports idempotent release', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, maxQueue: 5 } },
    });
    const lease = await limiter.acquire('p');
    const order = [];
    const waits = [1, 2, 3].map((n) =>
      limiter.acquire('p').then((l) => {
        order.push(n);
        return l;
      }),
    );

    lease.release();
    lease.release(); // second release must not decrement active twice

    const l1 = await waits[0];
    assert.deepEqual(order, [1]);
    assert.equal(limiter.snapshot('p').active, 1);
    l1.release();

    const l2 = await waits[1];
    l2.release();
    const l3 = await waits[2];
    l3.release();
    assert.deepEqual(order, [1, 2, 3]);
    assert.equal(limiter.snapshot('p').active, 0);
    assert.equal(limiter.snapshot('p').completed, 4);
  });

  it('times out queued waiters and frees the queue slot', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, maxQueue: 2, queueTimeoutMs: 20 } },
    });
    const lease = await limiter.acquire('p');
    const queued = limiter.acquire('p');
    const timedOut = limiter.acquire('p');

    await assert.rejects(
      queued,
      isControlError(CONCURRENCY_ERROR_CODES.QUEUE_TIMEOUT, { provider: 'p' }),
    );
    const snap = limiter.snapshot('p');
    assert.equal(snap.timedOut, 1);
    assert.equal(snap.queued, 1);
    assert.equal(snap.active, 1);

    // per-call timeout override
    await assert.rejects(
      timedOut,
      isControlError(CONCURRENCY_ERROR_CODES.QUEUE_TIMEOUT),
    );
    assert.equal(limiter.snapshot('p').timedOut, 2);
    assert.equal(limiter.snapshot('p').queued, 0);

    lease.release();
    const next = await limiter.acquire('p');
    assert.equal(limiter.snapshot('p').active, 1);
    next.release();
  });

  it('honors per-call queueTimeoutMs override', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, maxQueue: 1, queueTimeoutMs: 5_000 } },
    });
    const lease = await limiter.acquire('p');
    const started = Date.now();
    await assert.rejects(
      limiter.acquire('p', { queueTimeoutMs: 20 }),
      isControlError(CONCURRENCY_ERROR_CODES.QUEUE_TIMEOUT),
    );
    assert.ok(Date.now() - started < 1_000);
    lease.release();
  });
});

describe('ConcurrencyControl cancellation propagation', () => {
  it('rejects pre-aborted acquisition without consuming state', async () => {
    const limiter = new ConcurrencyControl();
    const controller = new AbortController();
    controller.abort(new Error('already cancelled'));

    await assert.rejects(
      limiter.acquire('p', { signal: controller.signal }),
      isControlError(CONCURRENCY_ERROR_CODES.ABORTED, { provider: 'p' }),
    );
    const snap = limiter.snapshot('p');
    assert.equal(snap.active, 0);
    assert.equal(snap.queued, 0);
    assert.equal(snap.cancelled, 1);
  });

  it('removes an aborted queued waiter cleanly and promotes the next waiter', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, maxQueue: 2, queueTimeoutMs: 5_000 } },
    });
    const lease = await limiter.acquire('p');
    const controller = new AbortController();
    const abortedWait = limiter.acquire('p', { signal: controller.signal });
    const nextWait = limiter.acquire('p');

    assert.equal(limiter.snapshot('p').queued, 2);
    controller.abort();
    await assert.rejects(abortedWait, isControlError(CONCURRENCY_ERROR_CODES.ABORTED));

    const snap = limiter.snapshot('p');
    assert.equal(snap.queued, 1);
    assert.equal(snap.cancelled, 1);
    assert.equal(snap.timedOut, 0);

    lease.release();
    const next = await nextWait;
    assert.equal(limiter.snapshot('p').active, 1);
    next.release();
    assert.equal(limiter.snapshot('p').active, 0);
    assert.equal(limiter.snapshot('p').cancelled, 1);
  });

  it('propagates an abort to a running task and its lease signal', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, maxQueue: 0 } },
    });
    const controller = new AbortController();
    const reason = new Error('upstream request cancelled');
    let observedSignal = null;
    let observedReason = null;
    let markStarted;
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });

    const runPromise = limiter.run(
      'p',
      ({ signal }) =>
        new Promise((resolve, reject) => {
          observedSignal = signal;
          signal.addEventListener(
            'abort',
            () => {
              observedReason = signal.reason;
              reject(signal.reason);
            },
            { once: true },
          );
          markStarted();
        }),
      { signal: controller.signal },
    );

    await started;
    assert.equal(limiter.snapshot('p').active, 1);
    controller.abort(reason);
    await assert.rejects(runPromise, (error) => error === reason);
    assert.equal(observedSignal.aborted, true);
    assert.equal(observedReason, reason);
    assert.equal(limiter.snapshot('p').active, 0);
  });

  it('releases the slot when run() task resolves or rejects', async () => {
    const limiter = new ConcurrencyControl();
    const result = await limiter.run('p', async ({ provider }) => `${provider}-ok`);
    assert.equal(result, 'p-ok');
    assert.equal(limiter.snapshot('p').active, 0);

    const boom = new Error('boom');
    await assert.rejects(
      limiter.run('p', async () => {
        throw boom;
      }),
      (error) => error === boom,
    );
    assert.equal(limiter.snapshot('p').active, 0);
  });

  it('run() rejects promptly on abort even when the task ignores its signal', async () => {
    const limiter = new ConcurrencyControl({ providers: { p: { maxConcurrency: 1 } } });
    const controller = new AbortController();
    const reason = new Error('client went away');
    const runPromise = limiter.run('p', () => new Promise(() => {}), {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(reason), 10);
    await assert.rejects(runPromise, (error) => error === reason);
    assert.equal(limiter.snapshot('p').active, 0);
  });
});

describe('ConcurrencyControl cooldown registry', () => {
  it('gates acquisitions during cooldown and reopens after expiry', async () => {
    let now = 1_000;
    const registry = new CooldownRegistry({ now: () => now });
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, cooldownMs: 500 } },
      cooldownRegistry: registry,
      now: () => now,
    });

    limiter.setCooldown('p', 1_000);
    await assert.rejects(
      limiter.acquire('p'),
      isControlError(CONCURRENCY_ERROR_CODES.COOLDOWN, {
        provider: 'p',
        cooldownUntil: 2_000,
        retryAfterMs: 1_000,
      }),
    );

    now += 400;
    assert.equal(limiter.isInCooldown('p'), true);
    assert.equal(limiter.getCooldownRemainingMs('p'), 600);
    const during = limiter.snapshot('p');
    assert.equal(during.cooldownActive, true);
    assert.equal(during.cooldownActiveMs, 400);
    assert.equal(during.cooldownRejected, 1);

    now += 700;
    assert.equal(limiter.isInCooldown('p'), false);
    const after = limiter.snapshot('p');
    assert.equal(after.cooldownActive, false);
    assert.equal(after.cooldownActiveMs, 1_000);

    const lease = await limiter.acquire('p');
    lease.release();
  });

  it('applies cooldown from a 429 response using numeric or HTTP-date Retry-After', async () => {
    let now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const limiter = new ConcurrencyControl({
      defaults: { cooldownMs: 5_000 },
      now: () => now,
    });
    limiter.reset();

    // Headers.get shape (Fetch API style), numeric delay-seconds
    const numeric = limiter.applyCooldown('numeric', {
      status: 429,
      headers: new Headers({ 'Retry-After': '3' }),
    });
    assert.equal(numeric.active, true);
    assert.equal(numeric.untilMs, now + 3_000);
    await assert.rejects(
      limiter.acquire('numeric'),
      isControlError(CONCURRENCY_ERROR_CODES.COOLDOWN, { retryAfterMs: 3_000 }),
    );

    // Plain object header and HTTP-date value
    const date = new Date(now + 7_000).toUTCString();
    const dated = limiter.applyCooldown('dated', {
      status: 429,
      headers: { 'retry-after': date },
    });
    assert.equal(dated.active, true);
    assert.equal(dated.untilMs, now + 7_000);

    // Fallback duration for 429 without Retry-After
    const fallback = limiter.applyCooldown('fallback', { status: 429 });
    assert.equal(fallback.active, true);
    assert.equal(fallback.untilMs, now + 5_000);

    // Retry-After on non-429 is still honored
    const retryOther = limiter.applyCooldown('other', { status: 503, retryAfterMs: 1_500 });
    assert.equal(retryOther.untilMs, now + 1_500);

    // Non-rate-limit without Retry-After does nothing
    assert.equal(limiter.applyCooldown('plain', { status: 500 }), null);
    assert.equal(limiter.isInCooldown('plain'), false);

    // Error object carried through errorClassifier
    now += 2_000;
    limiter.reset('err');
    const err = Object.assign(new Error('rate limited'), { status: 429 });
    const fromError = limiter.applyCooldown('err', { error: err });
    assert.equal(fromError.active, true);
    assert.equal(fromError.untilMs, now + 5_000);

    now += 10_000;
    const lease = await limiter.acquire('numeric');
    lease.release();
  });

  it('extends cooldown to the later expiry and tracks active duration', () => {
    let now = 0;
    const registry = new CooldownRegistry({ now: () => now });
    registry.setCooldown('p', 1_000, now);
    now = 200;
    registry.setCooldown('p', 500, now); // shorter: keep existing expiry
    assert.equal(registry.getInfo('p', now).untilMs, 1_000);
    now = 400;
    registry.setCooldown('p', 1_000, now); // extends to 1_400
    const info = registry.getInfo('p', now);
    assert.equal(info.untilMs, 1_400);
    assert.equal(info.remainingMs, 1_000);
    now = 1_500;
    const expired = registry.getInfo('p', now);
    assert.equal(expired.active, false);
    assert.equal(expired.accumulatedActiveMs, 1_400);
  });

  it('shares cooldown state across controllers using the shared registry', async () => {
    let now = 10_000;
    resetSharedCooldownRegistry();
    const a = new ConcurrencyControl({ now: () => now });
    const b = new ConcurrencyControl({ now: () => now });

    a.applyCooldown('shared-provider', { status: 429, retryAfterMs: 2_000 });
    await assert.rejects(
      b.acquire('shared-provider'),
      isControlError(CONCURRENCY_ERROR_CODES.COOLDOWN, { retryAfterMs: 2_000 }),
    );

    now += 2_000;
    const lease = await b.acquire('shared-provider');
    lease.release();
    resetSharedCooldownRegistry();
  });

  it('supports a caller-provided shared registry across independent controllers', async () => {
    let now = 0;
    const registry = new CooldownRegistry({ now: () => now });
    const a = new ConcurrencyControl({ cooldownRegistry: registry, now: () => now });
    const b = new ConcurrencyControl({ cooldownRegistry: registry, now: () => now });

    a.setCooldown('p', 500);
    assert.equal(b.isInCooldown('p'), true);
    now = 500;
    assert.equal(b.isInCooldown('p'), false);
    const lease = await b.acquire('p');
    lease.release();
  });

  it('clearCooldown ends the gate early while keeping accumulated stats', async () => {
    let now = 0;
    const limiter = new ConcurrencyControl({ now: () => now });
    limiter.setCooldown('p', 1_000);
    now = 300;
    limiter.clearCooldown('p');
    assert.equal(limiter.isInCooldown('p'), false);
    assert.equal(limiter.snapshot('p').cooldownActiveMs, 300);
    const lease = await limiter.acquire('p');
    lease.release();
  });
});

describe('ConcurrencyControl retry budget', () => {
  it('bounds retries per provider window and resets the window on expiry', () => {
    let now = 0;
    const limiter = new ConcurrencyControl({
      providers: {
        p: { retryBudget: { maxRetries: 2, windowMs: 1_000 } },
        q: { retryBudget: { maxRetries: 1, windowMs: 1_000 } },
      },
      now: () => now,
    });

    assert.equal(limiter.tryConsumeRetry('p'), true);
    assert.equal(limiter.tryConsumeRetry('p'), true);
    assert.equal(limiter.tryConsumeRetry('p'), false);
    assert.equal(limiter.snapshot('p').retriesUsed, 2);

    assert.throws(
      () => limiter.consumeRetry('p'),
      isControlError(CONCURRENCY_ERROR_CODES.RETRY_BUDGET_EXCEEDED, { provider: 'p' }),
    );
    assert.equal(limiter.snapshot('p').retriesUsed, 2);
    assert.equal(limiter.getRetryBudget('p').remaining, 0);
    assert.equal(limiter.getRetryBudget('p').resetAtMs, 1_000);

    // Independent provider budget is unaffected.
    assert.equal(limiter.consumeRetry('q').used, 1);
    assert.equal(limiter.tryConsumeRetry('q'), false);

    now = 1_000;
    const refreshed = limiter.getRetryBudget('p');
    assert.equal(refreshed.used, 0);
    assert.equal(refreshed.remaining, 2);
    assert.equal(refreshed.resetAtMs, null);

    assert.equal(limiter.tryConsumeRetry('p'), true);
    assert.equal(limiter.snapshot('p').retriesUsed, 3); // lifetime counter
  });

  it('runWithRetry retries failures only within the retry budget', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { retryBudget: { maxRetries: 2, windowMs: 5_000 } } },
    });
    let attempts = 0;
    const value = await limiter.runWithRetry(
      'p',
      async ({ attempt }) => {
        attempts++;
        if (attempt < 3) throw new Error(`fail-${attempt}`);
        return 'ok';
      },
      { maxAttempts: 5 },
    );

    assert.equal(value, 'ok');
    assert.equal(attempts, 3);
    assert.equal(limiter.snapshot('p').retriesUsed, 2);
    assert.equal(limiter.snapshot('p').active, 0);

    let exhaustedAttempts = 0;
    await assert.rejects(
      limiter.runWithRetry(
        'p',
        async () => {
          exhaustedAttempts++;
          throw new Error('still failing');
        },
        { maxAttempts: 5 },
      ),
      (error) => {
        assert.ok(error instanceof ConcurrencyControlError);
        assert.equal(error.code, CONCURRENCY_ERROR_CODES.RETRY_BUDGET_EXCEEDED);
        assert.equal(error.cause.message, 'still failing');
        return true;
      },
    );
    assert.equal(exhaustedAttempts, 1);
    assert.equal(limiter.snapshot('p').retriesUsed, 2);
  });

  it('runWithRetry stops when shouldRetry declines and does not consume budget', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { retryBudget: { maxRetries: 3, windowMs: 5_000 } } },
    });
    const fatal = Object.assign(new Error('bad request'), { status: 400 });
    await assert.rejects(
      limiter.runWithRetry(
        'p',
        async () => {
          throw fatal;
        },
        {
          maxAttempts: 4,
          shouldRetry: (error) => error.status >= 500,
        },
      ),
      (error) => error === fatal,
    );
    assert.equal(limiter.snapshot('p').retriesUsed, 0);
    assert.equal(limiter.snapshot('p').active, 0);
  });

  it('runWithRetry applies retryDelayMs and releases slots between attempts', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { maxConcurrency: 1, retryBudget: { maxRetries: 2, windowMs: 5_000 } } },
    });
    let attempts = 0;
    const value = await limiter.runWithRetry(
      'p',
      async () => {
        attempts++;
        assert.equal(limiter.snapshot('p').active, 1);
        if (attempts < 3) throw new Error('transient');
        return 'done';
      },
      { maxAttempts: 3, retryDelayMs: 5 },
    );
    assert.equal(value, 'done');
    assert.equal(attempts, 3);
    assert.equal(limiter.snapshot('p').active, 0);
  });

  it('runWithRetry honors Retry-After from an error before retrying', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { retryBudget: { maxRetries: 2, windowMs: 5_000 } } },
    });
    let attempts = 0;
    const startedAt = Date.now();
    const value = await limiter.runWithRetry(
      'p',
      async () => {
        attempts++;
        if (attempts === 1) {
          const limited = Object.assign(new Error('rate limited'), { status: 429 });
          limited.headers = { 'Retry-After': '0.04' };
          throw limited;
        }
        return 'ok';
      },
      { maxAttempts: 2 },
    );
    assert.equal(value, 'ok');
    assert.equal(attempts, 2);
    assert.ok(Date.now() - startedAt >= 30, 'retry must not start before Retry-After elapsed');
  });

  it('runWithRetry bounds total elapsed time and stops before an unaffordable retry delay', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { retryBudget: { maxRetries: 5, windowMs: 5_000 } } },
    });
    let attempts = 0;
    const startedAt = Date.now();
    await assert.rejects(
      limiter.runWithRetry(
        'p',
        async () => {
          attempts++;
          throw new Error('transient');
        },
        { maxAttempts: 5, retryDelayMs: 500, timeoutMs: 40 },
      ),
      (error) => {
        assert.ok(error instanceof ConcurrencyControlError);
        assert.equal(error.code, CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED);
        assert.equal(error.cause.message, 'transient');
        return true;
      },
    );
    assert.equal(attempts, 1);
    assert.ok(Date.now() - startedAt < 300, 'must not wait out a retry delay past the deadline');
    assert.equal(limiter.snapshot('p').active, 0);
  });

  it('runWithRetry aborts an in-flight attempt at the deadline and releases its slot', async () => {
    const limiter = new ConcurrencyControl({
      providers: { p: { retryBudget: { maxRetries: 5, windowMs: 5_000 } } },
    });
    const startedAt = Date.now();
    await assert.rejects(
      limiter.runWithRetry(
        'p',
        ({ signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
        { maxAttempts: 3, timeoutMs: 30 },
      ),
      (error) => {
        assert.ok(error instanceof ConcurrencyControlError);
        assert.equal(error.code, CONCURRENCY_ERROR_CODES.DEADLINE_EXCEEDED);
        return true;
      },
    );
    assert.ok(Date.now() - startedAt < 300);
    assert.equal(limiter.snapshot('p').active, 0);
  });
});

describe('ConcurrencyControl snapshot and factories', () => {
  it('exposes aggregate totals across providers and resets state', async () => {
    const limiter = createConcurrencyControl({
      providers: {
        a: { maxConcurrency: 1, maxQueue: 0 },
        b: { maxConcurrency: 1, maxQueue: 1, queueTimeoutMs: 10 },
      },
    });

    const a = await limiter.acquire('a');
    await assert.rejects(limiter.acquire('a'), isControlError(CONCURRENCY_ERROR_CODES.QUEUE_FULL));

    const bLease = await limiter.acquire('b');
    const bQueued = limiter.acquire('b');
    assert.equal(limiter.snapshot('b').queued, 1);
    await assert.rejects(limiter.acquire('b'), isControlError(CONCURRENCY_ERROR_CODES.QUEUE_FULL));

    limiter.tryConsumeRetry('a');
    const all = limiter.snapshot();
    assert.equal(all.providers.a.active, 1);
    assert.equal(all.providers.b.queued, 1);
    assert.equal(all.totals.rejected, 2);
    assert.equal(all.totals.retriesUsed, 1);
    assert.equal(all.totals.active, 2);
    assert.equal(all.totals.queued, 1);

    await assert.rejects(bQueued, isControlError(CONCURRENCY_ERROR_CODES.QUEUE_TIMEOUT));
    a.release();
    bLease.release();
    limiter.reset('a');
    assert.equal(limiter.snapshot('a').active, 0);
    assert.equal(limiter.snapshot('a').rejected, 0);
  });

  it('stats is an alias for snapshot', () => {
    const limiter = new ConcurrencyControl();
    const snap = limiter.stats('p');
    for (const key of [
      'active',
      'queued',
      'rejected',
      'timedOut',
      'cancelled',
      'cooldownActiveMs',
      'retriesUsed',
    ]) {
      assert.ok(Object.hasOwn(snap, key), `snapshot should expose ${key}`);
    }
  });

  it('validates invalid configuration', () => {
    assert.throws(
      () => new ConcurrencyControl({ defaults: { maxConcurrency: 0 } }),
      isControlError(CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT),
    );
    assert.throws(
      () => new ConcurrencyControl({ defaults: { maxQueue: -1 } }),
      isControlError(CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT),
    );
    assert.throws(
      () => new ConcurrencyControl({ defaults: { retryBudget: { maxRetries: -1, windowMs: 10 } } }),
      isControlError(CONCURRENCY_ERROR_CODES.INVALID_ARGUMENT),
    );
  });
});
