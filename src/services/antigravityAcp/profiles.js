import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { getActiveAntigravityAcpAccountId, resolveActiveAccount, setActiveAntigravityAcpAccount } from "./policy.js";
import { getSetting, setSetting } from "../settings.js";
import { getAntigravityAcpCachedQuota, inspectAntigravityAcpAccountQuota } from "./quota.js";
import {
  ACCOUNTS_SETTING, accountNameKey, getAccounts, nextDefaultAccountName, normalizeAccountName, validateAccounts, workerIdForAccount, isValidAccountId,
} from "./accounts.js";
import {
  accountHasLoginFile, accountPaths, getAntigravityAcpWorker, isDerivedWorkerMode, provisionAntigravityAcpAccountDirs, removeAntigravityAcpAccountDirs,
  registerPendingAntigravityAcpAccount, unregisterPendingAntigravityAcpAccount, isPendingAntigravityAcpAccount, verifyAntigravityAcpWorkerHealth,
} from "./workers.js";
import { DEFAULT_LIMIT_MS } from "./quota.js";
import { resetAntigravityAcpCatalogForTests, getAntigravityAcpAccountCatalog, invalidateAntigravityAcpAccountCatalog, getAntigravityAcpMergedModels, resolveAntigravityAcpModelRequest } from "./catalog.js";

const ENABLED_SETTING = "antigravity_acp_enabled";
const VALID_STATUSES = new Set(["ready", "needs_login", "unavailable"]);
const profileStatuses = new Map();
const limitedUntil = new Map();
const activeUse = new Map();
const slotUse = new Map();
const slotQueues = new Map();
let configGeneration = 0;
let clock = () => Date.now();

/** Test hook for the limit clock only. */
export function setAntigravityAcpClockForTests(fn) {
  clock = typeof fn === "function" ? fn : () => Date.now();
}

let clientLoaderOverride = null;
export function setAntigravityAcpClientLoaderForTests(fn) {
  clientLoaderOverride = fn;
}

export function resetAntigravityAcpRuntimeStateForTests() {
  profileStatuses.clear();
  limitedUntil.clear();
  activeUse.clear();
  slotUse.clear();
  slotQueues.clear();
  clientLoaderOverride = null;
  resetAntigravityAcpCatalogForTests();
}

export function getAntigravityAcpProfiles() {
  return getAccounts();
}

export function getAntigravityAcpConfigGeneration() {
  return configGeneration;
}

function bucketLimits(id) {
  const buckets = limitedUntil.get(id);
  if (!buckets) return {};
  for (const [bucket, until] of buckets) if (until <= clock()) buckets.delete(bucket);
  if (!buckets.size) limitedUntil.delete(id);
  return Object.fromEntries(buckets);
}

function isLimited(id) {
  const values = Object.values(bucketLimits(id));
  return values.length > 0 && values.every((until) => until > clock());
}

function needsLogin(id) {
  return isDerivedWorkerMode() && !accountHasLoginFile(id);
}

/** Marks one quota bucket, or every known/common bucket when bucket is omitted. */
export function markAntigravityAcpAccountLimited(accountId, resetAt = null, bucket = null) {
  if (!getAccounts().some(({ id }) => id === accountId)) return false;
  const now = clock();
  const until = Number.isFinite(resetAt) && resetAt > now ? resetAt : now + DEFAULT_LIMIT_MS;
  const map = limitedUntil.get(accountId) || new Map();
  for (const key of bucket ? [bucket] : ["gemini", "claude_gpt"]) map.set(key, until);
  limitedUntil.set(accountId, map);
  return true;
}

export function getAntigravityAcpBucketLimits(accountId) { return bucketLimits(accountId); }
export function isAntigravityAcpBucketLimited(accountId, bucket) { return (bucketLimits(accountId)[bucket] || 0) > clock(); }
export function getAntigravityAcpAccountLimitedUntil(accountId) {
  const values = Object.values(bucketLimits(accountId));
  return values.length && values.every((until) => until > clock()) ? Math.min(...values) : null;
}

/** Counts an in-flight request/login against an account so it cannot be deleted underneath it. Returns a release function. */
export function acquireAntigravityAcpAccountUse(accountId) {
  activeUse.set(accountId, (activeUse.get(accountId) || 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (activeUse.get(accountId) || 1) - 1;
    if (left <= 0) activeUse.delete(accountId); else activeUse.set(accountId, left);
  };
}

/** Synchronously snapshots routable accounts in list order; limited and needs_login accounts are skipped. */
export function snapshotAntigravityAcpCandidates() {
  const generation = configGeneration;
  return getAccounts().filter((a) => a.enabled && !isLimited(a.id) && !needsLogin(a.id) && !(isDerivedWorkerMode() && profileStatuses.get(a.id) === "needs_login"))
    .map((profile) => ({ profile: { ...profile, workerId: workerIdForAccount(profile.id) }, binding: { profileId: profile.id, workerId: workerIdForAccount(profile.id), generation } }));
}

/** True only while the binding still matches the live account configuration. */
export function isAntigravityAcpBindingCurrent(binding) {
  if (!binding || binding.generation !== configGeneration) return false;
  const account = getAccounts().find(({ id }) => id === binding.profileId);
  return account?.enabled === true && workerIdForAccount(account.id) === binding.workerId;
}

/** ACP is always active as a first-class OAuth provider when enabled accounts exist. */
export function isAntigravityAcpEnabled() {
  return getAccounts().some((account) => account.enabled);
}

export function setAntigravityAcpEnabled(enabled) {
  if (typeof enabled !== "boolean") return false;
  if (enabled && !getAccounts().some((account) => account.enabled)) return false;
  return setSetting(ENABLED_SETTING, enabled ? "true" : "false") !== null;
}

function writeAccounts(next, { bump }) {
  if (!validateAccounts(next)) return false;
  if (setSetting(ACCOUNTS_SETTING, JSON.stringify(next)) === null) return false;
  // Pure appends must not invalidate bindings of in-flight requests to other accounts.
  if (bump) configGeneration += 1;
  profileStatuses.clear();
  return true;
}

/**
 * Starts the first login of a brand-new account: a random id and isolated folders, but no list entry.
 * The account is listed only by commitNewAntigravityAcpAccount after the login verified; until then
 * it is "pending" so its worker resolves. Returns { ok, accountId }.
 */
export async function beginNewAntigravityAcpAccount() {
  const id = randomUUID().replaceAll("-", "");
  if (!registerPendingAntigravityAcpAccount(id)) return { ok: false, reason: "invalid" };
  if (!await provisionAntigravityAcpAccountDirs(id)) {
    unregisterPendingAntigravityAcpAccount(id);
    return { ok: false, reason: "provision_failed" };
  }
  return { ok: true, accountId: id };
}

/** Drops a pending account that never finished its login, including its folders and any partial token. */
export async function discardPendingAntigravityAcpAccount(accountId) {
  if (!isPendingAntigravityAcpAccount(accountId)) return false;
  unregisterPendingAntigravityAcpAccount(accountId);
  return removeAntigravityAcpAccountDirs(accountId);
}

/** Lists a verified pending account under the first free default name. Append-only: no generation bump. */
export function commitNewAntigravityAcpAccount(accountId, initialName = null, email = null) {
  if (!isPendingAntigravityAcpAccount(accountId)) return { ok: false, reason: "stale" };
  const current = getAccounts();
  if (current.some((a) => a.id === accountId)) return { ok: true, account: current.find((a) => a.id === accountId) };
  let chosenName = null;
  if (initialName && normalizeAccountName(initialName) && !current.some((a) => accountNameKey(a.name) === accountNameKey(initialName))) {
    chosenName = normalizeAccountName(initialName);
  } else if (email && normalizeAccountName(email) && !current.some((a) => accountNameKey(a.name) === accountNameKey(email))) {
    chosenName = normalizeAccountName(email);
  } else {
    chosenName = nextDefaultAccountName(current);
  }
  const account = { id: accountId, name: chosenName, enabled: true };
  if (email && typeof email === "string") account.email = email;
  if (!writeAccounts([...current, account], { bump: false })) return { ok: false, reason: "invalid" };
  unregisterPendingAntigravityAcpAccount(accountId);
  return { ok: true, account: { ...account } };
}

/** Renames an account. The name is only a label; the same uniqueness and length rules apply. */
export function renameAntigravityAcpAccount(accountId, name) {
  const clean = normalizeAccountName(name);
  if (clean === null) return { ok: false, reason: "invalid_name" };
  const accounts = getAccounts();
  if (!accounts.some((a) => a.id === accountId)) return { ok: false, reason: "not_found" };
  if (accounts.some((a) => a.id !== accountId && accountNameKey(a.name) === accountNameKey(clean))) return { ok: false, reason: "duplicate_name" };
  if (!writeAccounts(accounts.map((a) => (a.id === accountId ? { ...a, name: clean } : a)), { bump: false })) return { ok: false, reason: "invalid" };
  return { ok: true };
}

/** Creates the account entry and its isolated folders only; the account starts as needs_login. */
export async function addAntigravityAcpAccount(name) {
  const clean = normalizeAccountName(name);
  if (clean === null) return { ok: false, reason: "invalid_name" };
  const accounts = getAccounts();
  if (accounts.some((a) => accountNameKey(a.name) === accountNameKey(clean))) return { ok: false, reason: "duplicate_name" };
  const id = randomUUID().replaceAll("-", "");
  if (!await provisionAntigravityAcpAccountDirs(id)) return { ok: false, reason: "provision_failed" };
  // Re-read: another add may have committed while folders were being created.
  const current = getAccounts();
  if (current.some((a) => accountNameKey(a.name) === accountNameKey(clean))) {
    await removeAntigravityAcpAccountDirs(id);
    return { ok: false, reason: "duplicate_name" };
  }
  const account = { id, name: clean, enabled: true };
  if (!writeAccounts([...current, account], { bump: false })) {
    await removeAntigravityAcpAccountDirs(id);
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, account: { ...account } };
}

/** Deletes token files, the account folder, then the list entry. Refuses while a request or login uses the account. */
export async function removeAntigravityAcpAccount(accountId) {
  if (!isValidAccountId(accountId)) return { ok: false, reason: "invalid_id" };
  const accounts = getAccounts();
  if (!accounts.some((a) => a.id === accountId)) return { ok: false, reason: "not_found" };
  if (activeUse.has(accountId)) return { ok: false, reason: "account_busy" };
  const release = acquireAntigravityAcpAccountUse(accountId);
  try {
    if (!await removeAntigravityAcpAccountDirs(accountId)) return { ok: false, reason: "cleanup_failed" };
    if (!writeAccounts(getAccounts().filter((a) => a.id !== accountId), { bump: true })) return { ok: false, reason: "invalid" };
    limitedUntil.delete(accountId);
    if (getActiveAntigravityAcpAccountId() === accountId) setActiveAntigravityAcpAccount(null);
    invalidateAntigravityAcpAccountCatalog(accountId);
    return { ok: true };
  } finally {
    release();
  }
}

export function setAntigravityAcpAccountEnabled(accountId, enabled) {
  if (typeof enabled !== "boolean") return false;
  const accounts = getAccounts();
  if (!accounts.some((a) => a.id === accountId)) return false;
  const ok = writeAccounts(accounts.map((a) => (a.id === accountId ? { ...a, enabled } : a)), { bump: true });
  if (ok && !enabled && getActiveAntigravityAcpAccountId() === accountId) setActiveAntigravityAcpAccount(null);
  return ok;
}

/** Replaces the whole ordered list (order = routing order). Strict allowlist validation applies. */
export async function setAntigravityAcpProfiles(profiles, { expectedGeneration = null } = {}) {
  if (!validateAccounts(profiles)) return false;
  if (expectedGeneration !== null && expectedGeneration !== configGeneration) return false;
  const prev = getAccounts();
  const appendOnly = profiles.length >= prev.length && prev.every((a, i) => JSON.stringify(a) === JSON.stringify(profiles[i]));
  return writeAccounts(profiles, { bump: !appendOnly });
}

/**
 * Safely resolves the Google email from the agy CLI or legacy ACP token file.
 * Strict: Never logs, echoes, or exposes tokens. Fail-safe with short timeout.
 */
export async function fetchAntigravityAcpGoogleEmail(accountId, { timeoutMs = 4000, fetchFn = globalThis.fetch } = {}) {
  if (!isValidAccountId(accountId)) return null;
  let tokenData = null;
  const paths = accountPaths(accountId);
  for (const tokenPath of [paths.agyCliTokenFile, paths.agyTokenFile, paths.tokenFile]) {
    try {
      tokenData = JSON.parse(await readFile(tokenPath, "utf-8"));
      if (tokenData && typeof tokenData === "object") break;
    } catch {}
  }
  if (!tokenData || typeof tokenData !== "object") return null;

  // 1. Fast path: check id_token_email directly (agy acp v1.5.18 format)
  const idTokenEmail = typeof tokenData.id_token_email === "string" ? tokenData.id_token_email.trim()
    : typeof tokenData.token?.id_token_email === "string" ? tokenData.token.id_token_email.trim()
    : null;
  if (idTokenEmail && idTokenEmail.includes("@") && normalizeAccountName(idTokenEmail)) {
    return idTokenEmail;
  }

  const tryUserinfo = async (token) => {
    try {
      const userinfoRes = await fetchFn("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!userinfoRes.ok) return null;
      const userinfo = await userinfoRes.json().catch(() => null);
      const email = typeof userinfo?.email === "string" ? userinfo.email.trim() : null;
      return email && email.includes("@") && normalizeAccountName(email) ? email : null;
    } catch {
      return null;
    }
  };

  const tokenObj = tokenData.token && typeof tokenData.token === "object" ? tokenData.token : null;

  const directAccessToken = (typeof tokenData.access_token === "string" && tokenData.access_token.trim())
    || (typeof tokenObj?.access_token === "string" && tokenObj.access_token.trim())
    || null;

  if (directAccessToken) {
    const directEmail = await tryUserinfo(directAccessToken);
    if (directEmail) return directEmail;
  }

  const clientId = (typeof tokenData.client_id === "string" && tokenData.client_id.trim())
    || (typeof tokenObj?.client_id === "string" && tokenObj.client_id.trim())
    || null;

  const clientSecret = (typeof tokenData.client_secret === "string" && tokenData.client_secret.trim())
    || (typeof tokenObj?.client_secret === "string" && tokenObj.client_secret.trim())
    || null;

  const refreshToken = (typeof tokenData.refresh_token === "string" && tokenData.refresh_token.trim())
    || (typeof tokenObj?.refresh_token === "string" && tokenObj.refresh_token.trim())
    || null;

  const rawTokenUri = (typeof tokenData.token_uri === "string" && tokenData.token_uri.trim())
    || (typeof tokenObj?.token_uri === "string" && tokenObj.token_uri.trim())
    || null;

  const tokenUri = rawTokenUri && rawTokenUri.startsWith("https://")
    ? rawTokenUri
    : "https://oauth2.googleapis.com/token";

  if (!clientId || !clientSecret || !refreshToken) return null;

  try {
    const tokenRes = await fetchFn(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!tokenRes.ok) return null;
    const tokenJson = await tokenRes.json().catch(() => null);
    const refreshedAccessToken = typeof tokenJson?.access_token === "string" ? tokenJson.access_token.trim() : null;
    if (!refreshedAccessToken) return null;

    return await tryUserinfo(refreshedAccessToken);
  } catch {
    return null;
  }
}

/**
 * Synchronizes catalog (models) and account email for an ACP account.
 * Updates account name from id_token_email if currently default.
 */
export async function syncProfileCatalog(accountId, { force = true, createClient = clientLoaderOverride || undefined, fetchFn = globalThis.fetch } = {}) {
  if (!isValidAccountId(accountId)) return null;
  await syncAntigravityAcpAccountEmail(accountId, { fetchFn }).catch(() => null);
  return inspectAntigravityAcpAccountQuota(accountId, { mode: "models", force, ...(createClient ? { createClient } : {}) });
}

/**
 * Synchronizes email for an account if available.
 * If current account name is empty or default 'Akun N', sets name to email.
 */
export async function syncAntigravityAcpAccountEmail(accountId, { timeoutMs = 4000, fetchFn = globalThis.fetch } = {}) {
  const email = await fetchAntigravityAcpGoogleEmail(accountId, { timeoutMs, fetchFn });
  if (!email) return null;
  const accounts = getAccounts();
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return null;

  let shouldUpdate = false;
  let newName = account.name;

  if (account.email !== email) {
    shouldUpdate = true;
  }

  const isDefaultName = !account.name || /^Akun\s+\d+$/i.test(account.name);
  if (isDefaultName) {
    const nameTaken = accounts.some((a) => a.id !== accountId && accountNameKey(a.name) === accountNameKey(email));
    if (!nameTaken) {
      newName = email;
      shouldUpdate = true;
    }
  }

  if (shouldUpdate) {
    const updated = accounts.map((a) => (a.id === accountId ? { ...a, name: newName, email } : a));
    writeAccounts(updated, { bump: false });
  }

  return email;
}

/**
 * Called after a verified login. Fails closed when the account vanished or the worker mapping
 * changed while the attempt ran. Clears stale runtime state so the account becomes routable.
 */
export async function completeAntigravityAcpLogin(accountId, { expectedWorker = null, shouldCommit = null } = {}) {
  const known = () => getAccounts().some((a) => a.id === accountId) || isPendingAntigravityAcpAccount(accountId);
  if (!known()) return { ok: false, reason: "stale" };
  const worker = await getAntigravityAcpWorker(workerIdForAccount(accountId));
  if (!worker || !known()) return { ok: false, reason: "stale" };
  if (expectedWorker && (worker.launcher !== expectedWorker.launcher || worker.workspace !== expectedWorker.workspace || worker.loginLauncher !== expectedWorker.loginLauncher || worker.isolatedHome !== expectedWorker.isolatedHome || JSON.stringify(worker.launcherArgs || []) !== JSON.stringify(expectedWorker.launcherArgs || []) || JSON.stringify(worker.loginLauncherArgs || []) !== JSON.stringify(expectedWorker.loginLauncherArgs || []))) {
    return { ok: false, reason: "stale" };
  }
  if (typeof shouldCommit === "function" && !shouldCommit()) return { ok: false, reason: "cancelled" };
  let account = getAccounts().find((a) => a.id === accountId) || null;
  if (!account) {
    let email = null;
    try {
      email = await fetchAntigravityAcpGoogleEmail(accountId).catch(() => null);
    } catch {}
    const committed = commitNewAntigravityAcpAccount(accountId, email, email);
    if (!committed.ok) return { ok: false, reason: "stale" };
    account = committed.account;
  } else {
    try {
      await syncAntigravityAcpAccountEmail(accountId).catch(() => null);
      account = getAccounts().find((a) => a.id === accountId) || account;
    } catch {}
  }
  profileStatuses.delete(accountId);
  limitedUntil.delete(accountId);
  return { ok: true, account: { ...account } };
}

/** Status is runtime-only and contains no process output or secret-bearing details. */
export function setAntigravityAcpProfileStatus(profileId, status, binding = undefined) {
  if (!VALID_STATUSES.has(status)) return false;
  if (!getAccounts().some(({ id }) => id === profileId)) return false;
  if (binding !== undefined && (!binding || binding.profileId !== profileId || !isAntigravityAcpBindingCurrent(binding))) return false;
  profileStatuses.set(profileId, status);
  return true;
}

export function getAntigravityAcpProfileStatus(profileId) {
  const account = getAccounts().find(({ id }) => id === profileId);
  if (!account || !account.enabled) return "unavailable";
  if (isLimited(profileId)) return "limited";
  if (needsLogin(profileId)) return "needs_login";
  return profileStatuses.get(profileId) || (isDerivedWorkerMode() ? "ready" : "unavailable");
}

/** Verifies the account's worker health and marks the profile unavailable if unhealthy. */
export async function syncAntigravityAcpProfileHealth(accountId) {
  const account = getAccounts().find(({ id }) => id === accountId);
  if (!account) return { ok: false, reason: "not_found" };
  const health = await verifyAntigravityAcpWorkerHealth(workerIdForAccount(accountId));
  if (!health.ok) {
    setAntigravityAcpProfileStatus(accountId, "unavailable");
    return { ok: false, status: "unavailable", reason: health.reason };
  }
  return { ok: true, status: getAntigravityAcpProfileStatus(accountId), worker: health.worker };
}

export function listAntigravityAcpProfiles() {
  return getAccounts().map((account, index) => ({
    id: account.id,
    name: account.name,
    email: account.email || null,
    workerId: workerIdForAccount(account.id),
    priority: index,
    enabled: account.enabled,
    status: getAntigravityAcpProfileStatus(account.id),
    limitedUntil: getAntigravityAcpAccountLimitedUntil(account.id),
    quota: getAntigravityAcpCachedQuota(account.id) || null,
    active: getActiveAntigravityAcpAccountId() === account.id,
    buckets: getAntigravityAcpBucketLimits(account.id),
    inFlight: getAntigravityAcpInFlight(account.id),
    catalogSyncedAt: getAntigravityAcpAccountCatalog(account.id)?.syncedAt || null,
    modelCount: getAntigravityAcpAccountCatalog(account.id)?.models?.length || 0,
  }));
}

/** Accounts that may serve the model: enabled, routable, and not known to lack it. Unknown catalogs stay candidates and are checked on the session. */
export function snapshotAntigravityAcpActiveCandidate(model) {
  const id = getActiveAntigravityAcpAccountId();
  const accounts = getAccounts();
  const saved = accounts.find((a) => a.id === id);
  if (saved && !saved.enabled) return { candidate: null, reason: "disabled" };
  const active = resolveActiveAccount();
  if (!active) return { candidate: null, reason: "no_active" };
  if (!active.enabled) return { candidate: null, reason: "disabled" };
  if (needsLogin(active.id) || profileStatuses.get(active.id) === "needs_login") return { candidate: null, reason: "needs_login" };
  const catalog = getAntigravityAcpAccountCatalog(active.id);
  if (catalog && !resolveAntigravityAcpModelRequest(catalog, model)) return { candidate: null, reason: "model_missing" };
  const resolved = catalog ? resolveAntigravityAcpModelRequest(catalog, model) : null;
  if (resolved && isAntigravityAcpBucketLimited(active.id, resolved.entry.bucket || "gemini")) return { candidate: null, reason: "bucket_limited", bucket: resolved.entry.bucket || "gemini", resetAt: getAntigravityAcpBucketLimits(active.id)[resolved.entry.bucket || "gemini"] };
  const binding = { profileId: active.id, workerId: workerIdForAccount(active.id), generation: configGeneration };
  return { candidate: { profile: { ...active, workerId: binding.workerId }, binding }, reason: null };
}

/** @deprecated use snapshotAntigravityAcpActiveCandidate */
export function snapshotAntigravityAcpCandidatesForModel(model) {
  const { candidate } = snapshotAntigravityAcpActiveCandidate(model);
  return candidate ? [candidate] : [];
}

export function acquireAntigravityAcpAccountSlot(accountId, { cap = 1, timeoutMs = 120000, signal } = {}) {
  cap = Math.max(1, Number(cap) || 1);
  const attempt = () => {
    const used = slotUse.get(accountId) || 0;
    if (used < cap) { slotUse.set(accountId, used + 1); return Promise.resolve(makeSlotRelease(accountId)); }
    return null;
  };
  const immediate = attempt();
  if (immediate) return immediate;
  return new Promise((resolve, reject) => {
    const queue = slotQueues.get(accountId) || [];
    const entry = { resolve, reject, signal, timer: null, abort: null };
    const remove = () => { const i = queue.indexOf(entry); if (i >= 0) queue.splice(i, 1); };
    entry.abort = () => { remove(); clearTimeout(entry.timer); reject(Object.assign(new Error("ACP slot wait aborted"), { code: "ABORT_ERR" })); };
    if (signal?.aborted) return entry.abort();
    signal?.addEventListener("abort", entry.abort, { once: true });
    entry.timer = setTimeout(() => { remove(); signal?.removeEventListener("abort", entry.abort); reject(Object.assign(new Error("ACP concurrency queue timeout"), { code: "ACP_CONCURRENCY_LIMIT" })); }, Math.max(0, timeoutMs));
    entry.timer.unref?.();
    queue.push(entry); slotQueues.set(accountId, queue);
  });
}

function makeSlotRelease(accountId) {
  let released = false;
  return () => {
    if (released) return; released = true;
    const left = Math.max(0, (slotUse.get(accountId) || 1) - 1);
    if (left) slotUse.set(accountId, left); else slotUse.delete(accountId);
    const queue = slotQueues.get(accountId);
    if (queue?.length) {
      const entry = queue.shift(); clearTimeout(entry.timer); entry.signal?.removeEventListener("abort", entry.abort);
      slotUse.set(accountId, (slotUse.get(accountId) || 0) + 1);
      entry.resolve(makeSlotRelease(accountId));
    }
    if (!queue?.length) slotQueues.delete(accountId);
  };
}
export function getAntigravityAcpInFlight(accountId) { return slotUse.get(accountId) || 0; }

export function listAntigravityAcpModels() {
  const active = resolveActiveAccount();
  const owner = active && getAntigravityAcpAccountCatalog(active.id);
  if (owner?.models) return owner.models.map((m) => ({ ...m, availability: "active_account" }));
  return getAntigravityAcpMergedModels((id) => {
    const status = getAntigravityAcpProfileStatus(id);
    return status === "ready" || (!isDerivedWorkerMode() && !needsLogin(id) && profileStatuses.get(id) !== "unavailable" && profileStatuses.get(id) !== "needs_login");
  }).map((m) => ({ ...m, availability: "other_account" }));
}
