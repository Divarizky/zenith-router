import { getDb } from "../../db/index.js";

const DEFAULT_WINDOW_MS = 60 * 60 * 1000; // 1 jam
export const DEFAULT_TOKEN_BUDGET = Number(process.env.PROXY_TOKEN_BUDGET_PER_HOUR) > 0
  ? Number(process.env.PROXY_TOKEN_BUDGET_PER_HOUR)
  : 250_000; // 250k token/jam per lane (soft threshold proaktif)

const initializedDbs = new WeakSet();

function ensureTable(db = getDb()) {
  if (db && typeof db === "object" && initializedDbs.has(db)) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS proxy_token_usage (
      proxy_key TEXT NOT NULL,
      window_start INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      request_count INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (proxy_key, window_start)
    );
  `);
  if (db && typeof db === "object") initializedDbs.add(db);
  return db;
}

export function resetProxyTokenBudgetInit() {
  // WeakSet auto-tracks per-db instance; kept for backwards compatibility.
}

function normalizeProxyKey(proxyKeyOrPool) {
  if (!proxyKeyOrPool) return null;
  if (typeof proxyKeyOrPool === "object") {
    return String(proxyKeyOrPool.egress_ip || proxyKeyOrPool.id || proxyKeyOrPool.url || "").trim() || null;
  }
  return String(proxyKeyOrPool).trim() || null;
}

function getWindowStart(now, windowMs = DEFAULT_WINDOW_MS) {
  const safeWindow = Number(windowMs) > 0 ? Number(windowMs) : DEFAULT_WINDOW_MS;
  return Math.floor(now / safeWindow) * safeWindow;
}

/**
 * Catat pemakaian token untuk sebuah lane/egress IP pada window aktif.
 */
export function recordProxyTokenUsage({
  proxyKey,
  inputTokens = 0,
  outputTokens = 0,
  totalTokens = null,
  windowMs = DEFAULT_WINDOW_MS,
  now = Date.now(),
} = {}) {
  const key = normalizeProxyKey(proxyKey);
  if (!key) return null;

  const inTok = Math.max(0, Math.trunc(Number(inputTokens) || 0));
  const outTok = Math.max(0, Math.trunc(Number(outputTokens) || 0));
  const totTok = totalTokens !== null && totalTokens !== undefined
    ? Math.max(0, Math.trunc(Number(totalTokens) || 0))
    : inTok + outTok;

  const windowStart = getWindowStart(now, windowMs);
  const db = ensureTable();

  db.prepare(`
    INSERT INTO proxy_token_usage (proxy_key, window_start, input_tokens, output_tokens, total_tokens, request_count, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(proxy_key, window_start) DO UPDATE SET
      input_tokens = input_tokens + excluded.input_tokens,
      output_tokens = output_tokens + excluded.output_tokens,
      total_tokens = total_tokens + excluded.total_tokens,
      request_count = request_count + 1,
      updated_at = excluded.updated_at
  `).run(key, windowStart, inTok, outTok, totTok, now);

  return getProxyTokenUsage(key, { windowMs, now });
}

/**
 * Ambil statistik pemakaian token pada window aktif untuk satu lane/egress IP.
 */
export function getProxyTokenUsage(proxyKey, { windowMs = DEFAULT_WINDOW_MS, now = Date.now() } = {}) {
  const key = normalizeProxyKey(proxyKey);
  if (!key) return null;

  const windowStart = getWindowStart(now, windowMs);
  const db = ensureTable();
  const row = db.prepare(`
    SELECT proxy_key, window_start, input_tokens, output_tokens, total_tokens, request_count, updated_at
    FROM proxy_token_usage
    WHERE proxy_key = ? AND window_start = ?
  `).get(key, windowStart);

  if (!row) {
    return {
      proxy_key: key,
      window_start: windowStart,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      request_count: 0,
      updated_at: null,
    };
  }
  return row;
}

/**
 * Cek apakah sebuah lane/egress IP sudah melewati threshold token budget proaktif.
 */
export function isProxyTokenBudgetExceeded(
  proxyKey,
  { budgetTokens = DEFAULT_TOKEN_BUDGET, windowMs = DEFAULT_WINDOW_MS, now = Date.now() } = {}
) {
  const limit = Number(budgetTokens) || 0;
  if (limit <= 0) return false;
  const usage = getProxyTokenUsage(proxyKey, { windowMs, now });
  if (!usage) return false;
  return usage.total_tokens >= limit;
}

/**
 * Hapus catatan token usage untuk key tertentu (atau semua jika key tidak diberikan).
 */
export function clearProxyTokenUsage(proxyKey = null) {
  const db = ensureTable();
  if (proxyKey) {
    const key = normalizeProxyKey(proxyKey);
    if (!key) return 0;
    return db.prepare("DELETE FROM proxy_token_usage WHERE proxy_key = ?").run(key).changes;
  }
  return db.prepare("DELETE FROM proxy_token_usage").run().changes;
}
