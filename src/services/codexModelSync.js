import { getConnections, getDb } from "../db/index.js";
import { BaseExecutor } from "../executors/base.js";
import { getProvider } from "../providers/index.js";
import { applyConnectionAuth } from "./auth.js";
import { requireResolvedProxy } from "./proxyPools.js";
import { getSetting, setSetting } from "./settings.js";
import { needsTokenRefresh, refreshOAuthToken } from "./tokenRefresh.js";

const SYNC_TIMEOUT_MS = 20000;
const CLI_VERSION_FETCH_TIMEOUT_MS = 4000;
const CLI_VERSION_TTL_MS = 6 * 60 * 60 * 1000;
const CLI_VERSION_KEY = "codex.cli_version";
const CLI_VERSION_CHECKED_AT_KEY = "codex.cli_version_checked_at";
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const NPM_CODEX_LATEST_URL = "https://registry.npmjs.org/@openai/codex/latest";

function compareSemver(a, b) {
  const pa = String(a).split("-")[0].split(".").map(Number);
  const pb = String(b).split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Resolve the Codex CLI version to advertise to `/backend-api/codex/models`.
 * Precedence: `ZENITH_CODEX_CLI_VERSION` env -> cached setting -> builtin fallback.
 */
export function getCodexCliVersion(fallback = "0.172.0") {
  const envVer = process.env.ZENITH_CODEX_CLI_VERSION?.trim();
  if (envVer && SEMVER_RE.test(envVer)) return envVer;
  try {
    const cached = getSetting(CLI_VERSION_KEY, "").trim();
    if (cached && SEMVER_RE.test(cached) && compareSemver(cached, fallback) > 0) {
      return cached;
    }
  } catch {}
  return fallback;
}

/**
 * Best-effort refresh of the latest `@openai/codex` version from npm so new
 * `client_version`-gated models appear on sync without manual code bumps.
 */
export async function refreshCodexCliVersion({ force = false, fallback = "0.172.0" } = {}) {
  const envVer = process.env.ZENITH_CODEX_CLI_VERSION?.trim();
  if (envVer && SEMVER_RE.test(envVer)) return envVer;
  try {
    const checkedAt = Number(getSetting(CLI_VERSION_CHECKED_AT_KEY, "0")) || 0;
    if (!force && Date.now() - checkedAt < CLI_VERSION_TTL_MS) {
      return getCodexCliVersion(fallback);
    }
    const res = await fetch(NPM_CODEX_LATEST_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(CLI_VERSION_FETCH_TIMEOUT_MS),
    });
    setSetting(CLI_VERSION_CHECKED_AT_KEY, String(Date.now()));
    if (res.ok) {
      const data = await res.json();
      const latest = typeof data?.version === "string" ? data.version.trim() : "";
      if (latest && SEMVER_RE.test(latest) && compareSemver(latest, getCodexCliVersion(fallback)) > 0) {
        setSetting(CLI_VERSION_KEY, latest);
      }
    }
  } catch {}
  return getCodexCliVersion(fallback);
}

async function requestCodexModels(connection, provider) {
  const cliVersion = getCodexCliVersion(provider.transport.cliVersion);
  const headers = {
    ...provider.transport.headers,
    "User-Agent": `codex_cli_rs/${cliVersion}`,
    version: cliVersion,
    Accept: "application/json",
  };
  applyConnectionAuth(headers, connection);
  const accountId = connection.credentials?.account_id || connection.credentials?.accountId;
  if (accountId) headers["chatgpt-account-id"] = accountId;
  const url = `https://chatgpt.com/backend-api/codex/models?client_version=${encodeURIComponent(cliVersion)}`;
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

  await refreshCodexCliVersion({ fallback: getProvider("codex")?.transport?.cliVersion || "0.172.0" });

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
