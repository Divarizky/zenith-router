import { getConnections, getDb } from "../db/index.js";
import { BaseExecutor } from "../executors/base.js";
import { getProvider } from "../providers/index.js";
import { applyConnectionAuth } from "./auth.js";
import { requireResolvedProxy } from "./proxyPools.js";
import { needsTokenRefresh, refreshOAuthToken } from "./tokenRefresh.js";

const SYNC_TIMEOUT_MS = 20000;

async function requestCodexModels(connection, provider) {
  const headers = { ...provider.transport.headers, Accept: "application/json" };
  applyConnectionAuth(headers, connection);
  const accountId = connection.credentials?.account_id || connection.credentials?.accountId;
  if (accountId) headers["chatgpt-account-id"] = accountId;
  const url = `https://chatgpt.com/backend-api/codex/models?client_version=${encodeURIComponent(provider.transport.cliVersion)}`;
  return new BaseExecutor().execute({
    url, method: "GET", headers, timeoutMs: SYNC_TIMEOUT_MS, proxyUrl: requireResolvedProxy(connection),
  });
}

async function fetchCodexModelsForConnection(connection) {
  let current = connection;
  if (current.auth_type === "oauth" && needsTokenRefresh(current)) {
    try {
      current = (await refreshOAuthToken(current)) || current;
    } catch {}
  }

  const provider = getProvider("codex");
  let response = await requestCodexModels(current, provider);
  if (response.status === 401 && current.auth_type === "oauth" && current.credentials?.refresh_token) {
    try {
      const refreshed = await refreshOAuthToken(current, { force: true });
      if (refreshed) {
        current = refreshed;
        response = await requestCodexModels(current, provider);
      }
    } catch {}
  }

  if (!response.ok) return { ok: false, code: "upstream_error", status: response.status };
  const payload = await response.json();
  if (!Array.isArray(payload?.models)) return { ok: false, code: "upstream_error" };

  const models = payload.models.filter((m) => typeof m?.slug === "string" && m.slug.trim() && m.visibility !== "hide");
  return { ok: true, models };
}

function upsertCodexSyncedModels(models, { replace = false } = {}) {
  const db = getDb();
  const now = Date.now();
  const insert = db.prepare(
    "INSERT INTO synced_models (provider, model_id, name, synced_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider, model_id) DO UPDATE SET name = excluded.name, synced_at = excluded.synced_at"
  );
  db.exec("BEGIN");
  try {
    if (replace) {
      const keep = new Set(models.map((m) => m.slug));
      const existing = db.prepare("SELECT model_id FROM synced_models WHERE provider = 'codex'").all();
      const del = db.prepare("DELETE FROM synced_models WHERE provider = 'codex' AND model_id = ?");
      for (const row of existing) {
        if (!keep.has(row.model_id)) del.run(row.model_id);
      }
    }
    for (const m of models) insert.run("codex", m.slug, m.display_name || m.slug, now);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Discover models for the newly connected ChatGPT account. Never remove models
 * from another account's catalog or replace the builtin fallback on failure. */
export async function syncCodexModels(connection) {
  if (connection?.provider !== "codex" || !connection.credentials?.access_token) return;
  const fetched = await fetchCodexModelsForConnection(connection);
  if (!fetched.ok || !fetched.models.length) return;
  upsertCodexSyncedModels(fetched.models);
}

/**
 * Refresh the Codex model catalog across all active Codex accounts so both
 * manual dashboard syncs and scheduled refreshes stay up-to-date.
 * Returns `{ ok: true, models, liveIds }` or `{ ok: false, code, status? }`.
 */
export async function syncCodexCatalog() {
  const accounts = getConnections("codex").filter((c) => c.is_active === 1 && c.credentials?.access_token);
  if (accounts.length === 0) return { ok: false, code: "no_account" };

  const bySlug = new Map();
  let anySuccess = false;
  let allSucceeded = true;
  let lastFailure = null;

  for (const acc of accounts) {
    try {
      const res = await fetchCodexModelsForConnection(acc);
      if (!res.ok) {
        allSucceeded = false;
        lastFailure = res;
        continue;
      }
      anySuccess = true;
      for (const m of res.models) {
        if (!bySlug.has(m.slug)) bySlug.set(m.slug, m);
      }
    } catch {
      allSucceeded = false;
      lastFailure = { ok: false, code: "upstream_error" };
    }
  }

  if (!anySuccess) return lastFailure || { ok: false, code: "upstream_error" };
  const models = Array.from(bySlug.values());
  if (models.length === 0) return { ok: false, code: "empty" };

  upsertCodexSyncedModels(models, { replace: allSucceeded });
  return { ok: true, models, liveIds: models.map((m) => m.slug) };
}
