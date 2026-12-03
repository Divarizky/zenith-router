import { getSetting, setSetting } from "../settings.js";
import { getAccounts, isValidAccountId } from "./accounts.js";
import { accountHasLoginFile, isDerivedWorkerMode } from "./workers.js";
import { isAntigravityAcpBucketLimited } from "./profiles.js";
import { isLoopbackAddress } from "../../security.js";

const ACTIVE = "antigravity_acp_active_account";
const AUTO = "antigravity_acp_auto_switch";
const ACK = "antigravity_acp_auto_switch_ack";
const LAST = "antigravity_acp_last_switch";
const ALLOW_REMOTE = "antigravity.allow_remote";

export function isAntigravityAcpRemoteAllowed(remoteAddress) {
  return getSetting(ALLOW_REMOTE, "0") === "1" || !remoteAddress || isLoopbackAddress(remoteAddress);
}
let lastSwitch = null;
let switchWindows = new Map();
let clock = () => Date.now();

export function setAntigravityAcpPolicyClockForTests(fn) {
  clock = typeof fn === "function" ? fn : () => Date.now();
}

export function getActiveAntigravityAcpAccountId() {
  const id = getSetting(ACTIVE, "");
  return isValidAccountId(id) ? id : null;
}

export function setActiveAntigravityAcpAccount(id) {
  if (id !== null && id !== "" && (!isValidAccountId(id) || !getAccounts().some((a) => a.id === id && a.enabled))) return false;
  return setSetting(ACTIVE, id || "") !== null;
}

export function resolveActiveAccount() {
  const accounts = getAccounts();
  let id = getActiveAntigravityAcpAccountId();
  let account = accounts.find((a) => a.id === id && a.enabled);
  const ready = (a) => !isDerivedWorkerMode() || accountHasLoginFile(a.id);
  if (!account) {
    if (id) setActiveAntigravityAcpAccount(null);
    account = accounts.find((a) => a.enabled && ready(a)) || null;
    if (account) setActiveAntigravityAcpAccount(account.id);
  }
  return account ? { ...account } : null;
}

export function isAutoSwitchEnabled() {
  return getSetting(AUTO, "false") === "true" && !!getSetting(ACK, "");
}

export function setAutoSwitch(enabled, { acknowledged = false } = {}) {
  if (typeof enabled !== "boolean") return false;
  if (enabled && !acknowledged && !getSetting(ACK, "")) return false;
  if (enabled && acknowledged && setSetting(ACK, new Date().toISOString()) === null) return false;
  return setSetting(AUTO, enabled ? "true" : "false") !== null;
}

export function getLastAntigravityAcpSwitch() {
  if (lastSwitch) return { ...lastSwitch };
  try { const raw = getSetting(LAST, ""); lastSwitch = raw ? JSON.parse(raw) : null; } catch { lastSwitch = null; }
  return lastSwitch ? { ...lastSwitch } : null;
}

export function maybeAutoSwitchOnLimit({ accountId, bucket, resetAt }) {
  if (accountId !== getActiveAntigravityAcpAccountId()) return { switched: false, to: null };
  if (!isAutoSwitchEnabled()) return { switched: false, to: null };
  const from = getAccounts().find((a) => a.id === accountId);
  const now = clock();
  const reset = Number.isFinite(resetAt) && resetAt > now ? resetAt : now + 5 * 3600000;
  const key = bucket || "all";
  const previous = switchWindows.get(key);
  if (previous && previous > now) return { switched: false, to: null };
  const until = Math.min(reset, now + 5 * 3600000);
  const accounts = getAccounts();
  const start = accounts.findIndex((a) => a.id === accountId);
  const candidates = [...accounts.slice(start + 1), ...accounts.slice(0, Math.max(0, start))];
  const target = candidates.find((a) => a.enabled && (!isDerivedWorkerMode() || accountHasLoginFile(a.id)) && !isAntigravityAcpBucketLimited(a.id, bucket || "gemini"));
  if (!target || !setActiveAntigravityAcpAccount(target.id)) return { switched: false, to: null };
  switchWindows.set(key, until);
  lastSwitch = { from: from?.id || accountId, to: target.id, bucket: bucket || null, at: now, reason: "limit" };
  setSetting(LAST, JSON.stringify(lastSwitch));
  return { switched: true, to: target.id };
}

export function resetAntigravityAcpPolicyForTests() {
  lastSwitch = null;
  switchWindows = new Map();
  clock = () => Date.now();
  setSetting(ACTIVE, "");
  setSetting(AUTO, "false");
  setSetting(ACK, "");
  setSetting(LAST, "");
}
