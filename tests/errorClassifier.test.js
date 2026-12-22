import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ERROR_CLASSES,
  classifyError,
  parseRetryAfterMs,
  shouldPenalizeProxyHealth,
} from '../src/services/errorClassifier.js';

describe('classifyError', () => {
  it('classifies transport_refused errors', () => {
    const err = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8080'), { code: 'ECONNREFUSED' });
    assert.equal(classifyError(err), ERROR_CLASSES.TRANSPORT_REFUSED);

    const wrapped = new TypeError('fetch failed', { cause: err });
    assert.equal(classifyError(wrapped), ERROR_CLASSES.TRANSPORT_REFUSED);
    assert.equal(classifyError('connection refused by peer'), ERROR_CLASSES.TRANSPORT_REFUSED);
  });

  it('classifies transport_reset errors', () => {
    const err = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    assert.equal(classifyError(err), ERROR_CLASSES.TRANSPORT_RESET);
    assert.equal(classifyError(new Error('socket hang up')), ERROR_CLASSES.TRANSPORT_RESET);
  });

  it('classifies timeout errors including AbortError timeouts', () => {
    const err = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
    assert.equal(classifyError(err), ERROR_CLASSES.TIMEOUT);

    const abortTimeout = new Error('The operation was aborted due to timeout');
    abortTimeout.name = 'AbortError';
    assert.equal(classifyError(abortTimeout), ERROR_CLASSES.TIMEOUT);

    const domTimeout = new Error('signal timed out');
    domTimeout.name = 'TimeoutError';
    assert.equal(classifyError(domTimeout), ERROR_CLASSES.TIMEOUT);
  });

  it('classifies dns_error errors', () => {
    assert.equal(classifyError(Object.assign(new Error('getaddrinfo ENOTFOUND api.example.com'), { code: 'ENOTFOUND' })), ERROR_CLASSES.DNS_ERROR);
    assert.equal(classifyError(Object.assign(new Error('getaddrinfo EAI_AGAIN api.example.com'), { code: 'EAI_AGAIN' })), ERROR_CLASSES.DNS_ERROR);
    assert.equal(classifyError(new Error('DNS lookup timeout')), ERROR_CLASSES.DNS_ERROR);
  });

  it('classifies tls_error errors', () => {
    assert.equal(classifyError(Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })), ERROR_CLASSES.TLS_ERROR);
    assert.equal(classifyError(Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' })), ERROR_CLASSES.TLS_ERROR);
    assert.equal(classifyError(new Error('TLS handshake failed')), ERROR_CLASSES.TLS_ERROR);
  });

  it('classifies HTTP status errors', () => {
    assert.equal(classifyError({ status: 401 }), ERROR_CLASSES.AUTH_ERROR);
    assert.equal(classifyError({ statusCode: 403 }), ERROR_CLASSES.ACCESS_DENIED);
    assert.equal(classifyError(429), ERROR_CLASSES.RATE_LIMIT);
    assert.equal(classifyError({ status: 502 }), ERROR_CLASSES.UPSTREAM_UNAVAILABLE);
    assert.equal(classifyError(new Error('bad gateway'), { status: 503 }), ERROR_CLASSES.UPSTREAM_UNAVAILABLE);
    assert.equal(classifyError(504), ERROR_CLASSES.UPSTREAM_UNAVAILABLE);
  });

  it('classifies client_abort errors', () => {
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    assert.equal(classifyError(abortErr, { clientAbort: true }), ERROR_CLASSES.CLIENT_ABORT);
    assert.equal(classifyError(new Error('client disconnected before response')), ERROR_CLASSES.CLIENT_ABORT);
  });

  it('classifies stream_interrupted errors', () => {
    assert.equal(classifyError(new Error('truncated SSE stream')), ERROR_CLASSES.STREAM_INTERRUPTED);
    assert.equal(classifyError(new Error('upstream closed'), { truncated: true }), ERROR_CLASSES.STREAM_INTERRUPTED);
    assert.equal(classifyError(Object.assign(new Error('premature close'), { code: 'ERR_STREAM_PREMATURE_CLOSE' })), ERROR_CLASSES.STREAM_INTERRUPTED);
  });

  it('separates model unavailability and quota exhaustion from policy refusal', () => {
    assert.equal(classifyError(410), ERROR_CLASSES.MODEL_UNAVAILABLE);
    assert.equal(classifyError(402), ERROR_CLASSES.QUOTA_EXHAUSTED);
    assert.equal(classifyError({ status: 403 }), ERROR_CLASSES.ACCESS_DENIED);
    assert.equal(classifyError(new Error('FreeUsageLimitError: free usage limit reached')), ERROR_CLASSES.QUOTA_EXHAUSTED);
    assert.equal(classifyError(new Error('Model retired: model_deprecated')), ERROR_CLASSES.MODEL_UNAVAILABLE);
  });

  it('returns unknown for unrecognized or empty inputs', () => {
    assert.equal(classifyError(null), ERROR_CLASSES.UNKNOWN);
    assert.equal(classifyError(undefined), ERROR_CLASSES.UNKNOWN);
    assert.equal(classifyError(new Error('something completely unexpected')), ERROR_CLASSES.UNKNOWN);
    assert.equal(classifyError({ status: 400 }), ERROR_CLASSES.UNKNOWN);
  });
});

describe('parseRetryAfterMs', () => {
  it('parses numeric seconds', () => {
    assert.equal(parseRetryAfterMs('5'), 5000);
    assert.equal(parseRetryAfterMs('0'), 0);
    assert.equal(parseRetryAfterMs('1.5'), 1500);
    assert.equal(parseRetryAfterMs(12), 12000);
    assert.equal(parseRetryAfterMs('  30  '), 30000);
  });

  it('parses HTTP-date relative to nowMs', () => {
    const nowMs = Date.parse('2026-12-20T06:00:00.000Z');
    assert.equal(parseRetryAfterMs('Sun, 20 Dec 2026 06:00:45 GMT', nowMs), 45000);
    assert.equal(parseRetryAfterMs('Sun, 20 Dec 2026 05:59:00 GMT', nowMs), 0);
  });

  it('returns null for missing, negative, or invalid values', () => {
    assert.equal(parseRetryAfterMs(null), null);
    assert.equal(parseRetryAfterMs(undefined), null);
    assert.equal(parseRetryAfterMs(''), null);
    assert.equal(parseRetryAfterMs('-5'), null);
    assert.equal(parseRetryAfterMs(-1), null);
    assert.equal(parseRetryAfterMs('not-a-date'), null);
  });
});

describe('shouldPenalizeProxyHealth', () => {
  it('returns false for rate_limit, auth_error, access_denied, and client_abort', () => {
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.RATE_LIMIT), false);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.AUTH_ERROR), false);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.ACCESS_DENIED), false);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.CLIENT_ABORT), false);
  });

  it('does not penalize quota_exhausted or model_unavailable', () => {
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.QUOTA_EXHAUSTED), false);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.MODEL_UNAVAILABLE), false);
  });

  it('returns true for transport, timeout, dns, tls, upstream, stream, and unknown errors', () => {
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.TRANSPORT_REFUSED), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.TRANSPORT_RESET), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.TIMEOUT), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.DNS_ERROR), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.TLS_ERROR), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.UPSTREAM_UNAVAILABLE), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.STREAM_INTERRUPTED), true);
    assert.equal(shouldPenalizeProxyHealth(ERROR_CLASSES.UNKNOWN), true);
  });
});
