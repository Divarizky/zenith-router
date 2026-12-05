const TRANSPORT_FAILURE_RE = /"type":"transport_error"/;

export function isTransportFailure(res, bodyText) {
  return res.status === 502 && TRANSPORT_FAILURE_RE.test(bodyText || "");
}

/**
 * Retry-After (RFC 9110 §10.2.3): berupa detik (delta-seconds) atau tanggal HTTP (IMF-fixdate).
 * Mengembalikan milidetik > 0, atau null bila nilai kosong, invalid, atau tanggal sudah lampau.
 */
export function parseRetryAfterMs(value, nowMs = Date.now()) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  const sec = Number(raw);
  if (Number.isFinite(sec)) return sec > 0 ? sec * 1000 : null;

  // IMF-fixdate wajib berakhir "GMT"; Date.parse menolak string tanpa pola ini.
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(raw)) return null;
  const targetMs = Date.parse(raw);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  return diffMs > 0 ? diffMs : null;
}

function secondsToMs(value) {
  const sec = typeof value === "string" ? parseFloat(value) : Number(value);
  return Number.isFinite(sec) && sec > 0 ? Math.ceil(sec * 1000) : null;
}

// reset_at may be epoch seconds, epoch milliseconds, or an ISO-8601 timestamp.
// Epoch seconds are below 1e11 until the year 5138, so smaller values are seconds.
function resetAtToMs(value, nowMs) {
  let target = null;
  if (typeof value === "number" || (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()))) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    target = n < 1e11 ? n * 1000 : n;
  } else if (typeof value === "string") {
    target = Date.parse(value);
  }
  if (!Number.isFinite(target)) return null;
  const diff = target - nowMs;
  return diff > 0 ? diff : null;
}

/**
 * Reads the reset hint from an upstream rate-limit response. Order: Retry-After header,
 * then a structured reset_at (epoch or ISO), then retry_after (seconds) in the body, then
 * Google RetryInfo / ErrorInfo details. The first hint found wins.
 *
 * `authoritative` is true only when the upstream named an absolute reset (reset_at or a
 * Google quota reset timestamp) or sent a Retry-After. A bare default is not authoritative,
 * so it can never shorten an existing lock.
 */
export function extractRetryHint(res, bodyText, nowMs = Date.now()) {
  const retryAfter = parseRetryAfterMs(res?.headers?.get?.("retry-after"), nowMs);
  if (retryAfter !== null) return { ms: retryAfter, authoritative: true, source: "retry-after" };

  if (!bodyText || typeof bodyText !== "string") return null;

  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    return null;
  }
  const errorObj = payload?.error && typeof payload.error === "object" ? payload.error : payload;

  const structuredReset = resetAtToMs(payload?.reset_at ?? errorObj?.reset_at, nowMs);
  if (structuredReset !== null) return { ms: structuredReset, authoritative: true, source: "reset_at" };

  const directRetryAfter = secondsToMs(payload?.retry_after ?? errorObj?.retry_after);
  if (directRetryAfter !== null) return { ms: directRetryAfter, authoritative: true, source: "retry_after" };

  const details = Array.isArray(errorObj?.details) ? errorObj.details : [];
  for (const item of details) {
    // 1. Google RetryInfo: retryDelay format "123.456s" or numeric
    const retryDelay = secondsToMs(item?.retryDelay);
    if (retryDelay !== null) return { ms: retryDelay, authoritative: true, source: "google-retry-info" };

    // 2. Google ErrorInfo metadata
    const meta = item?.metadata;
    if (meta && typeof meta === "object") {
      if (meta.quotaResetTimeStamp) {
        const diffMs = resetAtToMs(String(meta.quotaResetTimeStamp), nowMs);
        if (diffMs !== null) return { ms: diffMs, authoritative: true, source: "google-quota-reset" };
      }
      const resetDelay = secondsToMs(meta.quotaResetDelay);
      if (resetDelay !== null) return { ms: resetDelay, authoritative: true, source: "google-quota-delay" };
    }
  }
  return null;
}

/**
 * Numeric duration helper kept for existing callers: returns the hinted wait in ms, or the
 * default when upstream stated nothing usable. Behaviour matches the pre-#4 contract.
 */
export function extractQuotaCooldownMs(res, bodyText, defaultDurationMs = 60000, nowMs = Date.now()) {
  const hint = extractRetryHint(res, bodyText, nowMs);
  return hint ? hint.ms : defaultDurationMs;
}

/**
 * Record the raw upstream Kiro 400 diagnostic without exposing credentials.
 * The response body has already been bounded by readErrorText; keep the log
 * bounded again because provider validation errors can echo large payloads.
 */
