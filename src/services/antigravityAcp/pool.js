import { realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { getSetting } from "../settings.js";
import { getAntigravityAcpWorker } from "./workers.js";
import { getAntigravityAcpConfigGeneration } from "./profiles.js";

const entries = new Map();
const detachedSessions = new Map();
const DEFAULT_IDLE_TTL = 10 * 60_000;
const DEFAULT_MAX_AGE = 30 * 60_000;
const DEFAULT_MAX_TURNS = 50;
const DEFAULT_MAX_SESSIONS = 20;

function parsePositiveIntEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const getIdleTtl = () => parsePositiveIntEnv("ZENITH_AGY_POOL_IDLE_TTL_MS", DEFAULT_IDLE_TTL);
const getMaxAge = () => parsePositiveIntEnv("ZENITH_AGY_POOL_MAX_AGE_MS", DEFAULT_MAX_AGE);
const getMaxTurns = () => parsePositiveIntEnv("ZENITH_AGY_POOL_MAX_TURNS", DEFAULT_MAX_TURNS);
const getMaxSessions = () => parsePositiveIntEnv("ZENITH_AGY_POOL_MAX_SESSIONS", DEFAULT_MAX_SESSIONS);
let factory = null;

export function isAntigravityAcpPoolEnabled() {
  return getSetting("antigravity.pool.enabled") !== "0" && process.env.ZENITH_AGY_POOL_ENABLED !== "0";
}

async function fingerprint(worker) {
  try {
    const launcher = await realpath(worker.launcher);
    const info = await stat(launcher);
    return JSON.stringify([launcher, info.mtimeMs, info.size, worker.isolatedHome]);
  } catch { return null; }
}

function snapshotSessionsForResume(entry) {
  if (!entry?.sessions?.size || (!entry.supportsSessionResume && !entry.supportsSessionLoad)) {
    return;
  }
  const saved = new Map();
  for (const [sessionKey, session] of entry.sessions) {
    const sid = session?.sessionId || session?.session?.sessionId;
    if (sid) saved.set(sessionKey, { ...session, sessionId: sid, needsResume: true });
  }
  if (!saved.size) return;
  while (saved.size > getMaxSessions()) saved.delete(saved.keys().next().value);
  detachedSessions.set(entry.key, { fingerprint: entry.fingerprint, sessions: saved });
}

async function destroy(entry, { preserveSessions = true } = {}) {
  if (!entry || entry.closed) return;
  entry.closed = true;
  clearTimeout(entry.timer);
  entries.delete(entry.key);
  if (preserveSessions) snapshotSessionsForResume(entry);
  else detachedSessions.delete(entry.key);
  entry.sessions?.clear();
  try { entry.unsubscribeClose?.(); } catch {}
  try { await entry.client.close?.(); } catch {}
}

export function hashPooledAcpValue(value) {
  return createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex");
}

function touchSession(entry, key, session) {
  session.lastUsed = Date.now();
  entry.sessions.delete(key);
  entry.sessions.set(key, session);
}

function normalizedToolCall(call) {
  const name = typeof call?.function?.name === "string" ? call.function.name.trim()
    : typeof call?.name === "string" ? call.name.trim() : "";
  const rawArguments = call?.function?.arguments ?? call?.arguments ?? {};
  let argumentsValue = rawArguments;
  if (typeof rawArguments === "string") {
    try { argumentsValue = JSON.parse(rawArguments); } catch { argumentsValue = rawArguments; }
  }
  return { name, arguments: argumentsValue };
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]));
  return value;
}

function toolCallsMatch(nextCalls, assistantToolCalls) {
  if (!Array.isArray(nextCalls) || !Array.isArray(assistantToolCalls) || nextCalls.length !== assistantToolCalls.length) return false;
  return nextCalls.every((call, index) => hashPooledAcpValue(canonicalValue(normalizedToolCall(call))) === hashPooledAcpValue(canonicalValue(normalizedToolCall(assistantToolCalls[index]))));
}

function normalizeAssistantText(value) {
  return String(value ?? "")
    .replace(/<zenith_tool_result\b[^>]*>[\s\S]*?<\/zenith_tool_result>/gi, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function assistantMessageMatches(next, session) {
  if (next?.role !== "assistant") return false;
  if (Array.isArray(session.assistantToolCalls) && session.assistantToolCalls.length > 0) {
    return toolCallsMatch(next.tool_calls, session.assistantToolCalls);
  }
  if (typeof session.assistantText === "string") return normalizeAssistantText(next.content) === normalizeAssistantText(session.assistantText);
  return !session.assistantHash || hashPooledAcpValue(next) === session.assistantHash;
}

/** Find an isolated conversation session whose prior messages are a prefix. */
export function findPooledAcpSession(entry, { clientSession, requestedModel, requestedEffort, systemPromptHash, messages } = {}) {
  if (!entry?.sessions || !clientSession || !Array.isArray(messages)) return null;
  const source = clientSession.source ?? null;
  const clientSessionKey = clientSession.key ?? "anonymous";
  const strictTranscript = source !== "header" && source !== "body";
  const messageHashes = messages.map(hashPooledAcpValue);
  let best = null;
  for (const [key, session] of [...entry.sessions]) {
    if (session.clientSessionKey !== clientSessionKey || session.clientSessionSource !== source) continue;
    if (session.requestedModel !== requestedModel || session.requestedEffort !== requestedEffort || session.systemPromptHash !== systemPromptHash) continue;
    if (strictTranscript && messageHashes.length <= session.messageHashes.length) continue;
    if (session.messageHashes.length > messageHashes.length) continue;
    if (!session.messageHashes.every((hash, index) => hash === messageHashes[index])) continue;
    let matchedPrefixLen = session.messageHashes.length;
    const next = messages[matchedPrefixLen];
    if (strictTranscript) {
      if (!assistantMessageMatches(next, session)) continue;
      matchedPrefixLen++;
    } else if (assistantMessageMatches(next, session)) {
      matchedPrefixLen++;
    }
    if (!best || matchedPrefixLen > best.matchedPrefixLen) best = { key, ...session, matchedPrefixLen };
  }
  if (!best) return null;
  touchSession(entry, best.key, entry.sessions.get(best.key));
  return best;
}

/** Remember a successful ACP turn, evicting the least-recently-used session. */
export function rememberPooledAcpSession(entry, session) {
  if (!entry?.sessions || !session?.key) return;
  entry.sessions.delete(session.key);
  entry.sessions.set(session.key, { ...session, sessionId: session.sessionId || session.session?.sessionId || null, needsResume: false, lastUsed: Date.now() });
  while (entry.sessions.size > getMaxSessions()) entry.sessions.delete(entry.sessions.keys().next().value);
}

export function invalidatePooledAcpSession(entry, key) {
  if (!key) return;
  if (entry?.sessions) entry.sessions.delete(key);
  const saved = entry?.key ? detachedSessions.get(entry.key) : null;
  if (saved?.sessions) {
    saved.sessions.delete(key);
    if (!saved.sessions.size) detachedSessions.delete(entry.key);
  }
}

function expire(entry) {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { if (!entry.busy) void destroy(entry); }, getIdleTtl());
  entry.timer.unref?.();
}

/** Lease an initialized client. The caller must hold the authoritative account slot. */
export async function acquirePooledAcpClient(profile, binding, { signal, createClient = factory } = {}) {
  if (!isAntigravityAcpPoolEnabled()) throw Object.assign(new Error("ACP pool disabled"), { code: "ACP_POOL_DISABLED" });
  const worker = await getAntigravityAcpWorker(profile.workerId);
  if (!worker) throw Object.assign(new Error("ACP worker unavailable"), { code: "ACP_LOCAL_UNAVAILABLE" });
  const generation = binding?.generation ?? getAntigravityAcpConfigGeneration();
  const key = `${profile.id}:${profile.workerId}:${generation}`;
  const fingerprintValue = await fingerprint(worker);
  await Promise.all([...entries.values()].filter((candidate) => candidate.key.startsWith(`${profile.id}:${profile.workerId}:`) && candidate.key !== key).map((candidate) => destroy(candidate, { preserveSessions: false })));
  for (const detachedKey of [...detachedSessions.keys()]) {
    if (detachedKey.startsWith(`${profile.id}:${profile.workerId}:`) && detachedKey !== key) detachedSessions.delete(detachedKey);
  }
  let entry = entries.get(key);
  if (entry && (entry.factory !== createClient || entry.fingerprint !== fingerprintValue || Date.now() - entry.created >= getMaxAge() || entry.turns >= getMaxTurns())) {
    const preserveSessions = entry.fingerprint === fingerprintValue && entry.factory === createClient;
    await destroy(entry, { preserveSessions }); entry = null;
  }
  if (entry?.busy) throw Object.assign(new Error("ACP worker already leased"), { code: "ACP_POOL_BUSY" });
  if (entry && Date.now() - entry.lastUsed > getIdleTtl()) { await destroy(entry); entry = null; }
  if (!entry) {
    if (!createClient) throw Object.assign(new Error("ACP worker factory unavailable"), { code: "ACP_LOCAL_UNAVAILABLE" });
    const client = await createClient(profile.workerId, { signal });
    let supportsSystemPromptAppend = false;
    let supportsSessionResume = false;
    let supportsSessionLoad = false;
    let promptCapabilities;
    try {
      const initialized = await client.initialize({ protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "zenith-router", version: "1" } });
      if (initialized?.protocolVersion !== 1) throw Object.assign(new Error("ACP protocol version mismatch"), { code: "ACP_PROTOCOL_VERSION" });
      const caps = initialized?.agentCapabilities || {};
      supportsSystemPromptAppend = caps?._meta?.antigravity?.systemPrompt?.append === true;
      supportsSessionResume = Boolean(caps?.sessionCapabilities?.resume || caps?.session_capabilities?.resume);
      supportsSessionLoad = caps?.loadSession === true || caps?.load_session === true;
      promptCapabilities = caps?.promptCapabilities;
    } catch (error) { await client.close?.(); throw error; }
    const restoredSessions = new Map();
    const saved = detachedSessions.get(key);
    if (saved && saved.fingerprint === fingerprintValue && (supportsSessionResume || supportsSessionLoad)) {
      for (const [sessionKey, session] of saved.sessions) restoredSessions.set(sessionKey, { ...session, needsResume: true });
    }
    detachedSessions.delete(key);
    entry = { key, client, factory: createClient, supportsSystemPromptAppend, supportsSessionResume, supportsSessionLoad, promptCapabilities, fingerprint: fingerprintValue, created: Date.now(), lastUsed: Date.now(), turns: 0, busy: false, closed: false, timer: null, unsubscribeClose: null, sessions: restoredSessions };
    entry.unsubscribeClose = client.onClose?.(() => { if (!entry.closed) void destroy(entry); }) || null;
    entries.set(key, entry);
  }
  entry.busy = true;
  clearTimeout(entry.timer);
  return { client: entry.client, entry, initialized: true, supportsSystemPromptAppend: Boolean(entry.supportsSystemPromptAppend), supportsSessionResume: Boolean(entry.supportsSessionResume), supportsSessionLoad: Boolean(entry.supportsSessionLoad), promptCapabilities: entry.promptCapabilities, released: false };
}

export async function releasePooledAcpClient(lease, { error = null, promptDispatched = false, aborted = false } = {}) {
  const entry = lease?.entry;
  if (!entry || lease.released) return;
  lease.released = true;
  entry.turns++;
  entry.busy = false;
  entry.lastUsed = Date.now();
  if (error || aborted || promptDispatched && error || entry.turns >= getMaxTurns() || Date.now() - entry.created >= getMaxAge()) await destroy(entry);
  else expire(entry);
}

export async function drainPool(accountId = null) {
  for (const detachedKey of [...detachedSessions.keys()]) {
    if (accountId === null || detachedKey.startsWith(`${accountId}:`)) detachedSessions.delete(detachedKey);
  }
  await Promise.all([...entries.values()].filter((entry) => accountId === null || entry.key.startsWith(`${accountId}:`)).map((entry) => destroy(entry, { preserveSessions: false })));
}

export function setAntigravityAcpPoolClientFactoryForTests(create) { factory = typeof create === "function" ? create : null; }
export async function resetAntigravityAcpPoolForTests() { await drainPool(); factory = null; }

for (const event of ["beforeExit", "SIGTERM", "SIGINT"]) process.once(event, () => { void drainPool(); });
