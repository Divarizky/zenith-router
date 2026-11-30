import { realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { getSetting } from "../settings.js";
import { getAntigravityAcpWorker } from "./workers.js";
import { getAntigravityAcpConfigGeneration } from "./profiles.js";

const entries = new Map();
const IDLE_TTL = 10 * 60_000;
const MAX_AGE = 30 * 60_000;
const MAX_TURNS = 50;
const MAX_SESSIONS = 20;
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

async function destroy(entry) {
  if (!entry || entry.closed) return;
  entry.closed = true;
  clearTimeout(entry.timer);
  entries.delete(entry.key);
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

/** Find an isolated conversation session whose prior messages are a prefix. */
export function findPooledAcpSession(entry, { clientSession, requestedModel, requestedEffort, systemPromptHash, messages } = {}) {
  if (!entry?.sessions || !clientSession?.key || !["header", "body"].includes(clientSession.source)) return null;
  const messageHashes = messages.map(hashPooledAcpValue);
  for (const [key, session] of [...entry.sessions]) {
    if (session.clientSessionKey !== clientSession.key || session.clientSessionSource !== clientSession.source) continue;
    if (session.requestedModel !== requestedModel || session.requestedEffort !== requestedEffort || session.systemPromptHash !== systemPromptHash) continue;
    if (session.messageHashes.length > messageHashes.length) continue;
    if (!session.messageHashes.every((hash, index) => hash === messageHashes[index])) continue;
    let matchedPrefixLen = session.messageHashes.length;
    const next = messages[matchedPrefixLen];
    if (next?.role === "assistant" && (!session.assistantHash || hashPooledAcpValue(next) === session.assistantHash)) matchedPrefixLen++;
    touchSession(entry, key, session);
    return { key, ...session, matchedPrefixLen };
  }
  return null;
}

/** Remember a successful ACP turn, evicting the least-recently-used session. */
export function rememberPooledAcpSession(entry, session) {
  if (!entry?.sessions || !session?.key) return;
  entry.sessions.delete(session.key);
  entry.sessions.set(session.key, { ...session, lastUsed: Date.now() });
  while (entry.sessions.size > MAX_SESSIONS) entry.sessions.delete(entry.sessions.keys().next().value);
}

export function invalidatePooledAcpSession(entry, key) {
  if (entry?.sessions && key) entry.sessions.delete(key);
}

function expire(entry) {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { if (!entry.busy) void destroy(entry); }, IDLE_TTL);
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
  await Promise.all([...entries.values()].filter((candidate) => candidate.key.startsWith(`${profile.id}:${profile.workerId}:`) && candidate.key !== key).map(destroy));
  let entry = entries.get(key);
  if (entry && (entry.factory !== createClient || entry.fingerprint !== fingerprintValue || Date.now() - entry.created >= MAX_AGE || entry.turns >= MAX_TURNS)) {
    await destroy(entry); entry = null;
  }
  if (entry?.busy) throw Object.assign(new Error("ACP worker already leased"), { code: "ACP_POOL_BUSY" });
  if (entry && Date.now() - entry.lastUsed > IDLE_TTL) { await destroy(entry); entry = null; }
  if (!entry) {
    if (!createClient) throw Object.assign(new Error("ACP worker factory unavailable"), { code: "ACP_LOCAL_UNAVAILABLE" });
    const client = await createClient(profile.workerId, { signal });
    let supportsSystemPromptAppend = false;
    let promptCapabilities;
    try {
      const initialized = await client.initialize({ protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "zenith-router", version: "1" } });
      if (initialized?.protocolVersion !== 1) throw Object.assign(new Error("ACP protocol version mismatch"), { code: "ACP_PROTOCOL_VERSION" });
      supportsSystemPromptAppend = initialized?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append === true;
      promptCapabilities = initialized?.agentCapabilities?.promptCapabilities;
    } catch (error) { await client.close?.(); throw error; }
    entry = { key, client, factory: createClient, supportsSystemPromptAppend, promptCapabilities, fingerprint: fingerprintValue, created: Date.now(), lastUsed: Date.now(), turns: 0, busy: false, closed: false, timer: null, unsubscribeClose: null, sessions: new Map() };
    entry.unsubscribeClose = client.onClose?.(() => { if (!entry.closed) void destroy(entry); }) || null;
    entries.set(key, entry);
  }
  entry.busy = true;
  clearTimeout(entry.timer);
  return { client: entry.client, entry, initialized: true, supportsSystemPromptAppend: Boolean(entry.supportsSystemPromptAppend), promptCapabilities: entry.promptCapabilities, released: false };
}

export async function releasePooledAcpClient(lease, { error = null, promptDispatched = false, aborted = false } = {}) {
  const entry = lease?.entry;
  if (!entry || lease.released) return;
  lease.released = true;
  entry.turns++;
  entry.busy = false;
  entry.lastUsed = Date.now();
  if (error || aborted || promptDispatched && error || entry.turns >= MAX_TURNS || Date.now() - entry.created >= MAX_AGE) await destroy(entry);
  else expire(entry);
}

export async function drainPool(accountId = null) {
  await Promise.all([...entries.values()].filter((entry) => accountId === null || entry.key.startsWith(`${accountId}:`)).map(destroy));
}

export function setAntigravityAcpPoolClientFactoryForTests(create) { factory = typeof create === "function" ? create : null; }
export async function resetAntigravityAcpPoolForTests() { await drainPool(); factory = null; }

for (const event of ["beforeExit", "SIGTERM", "SIGINT"]) process.once(event, () => { void drainPool(); });
