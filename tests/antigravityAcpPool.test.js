import test from "node:test";
import assert from "node:assert/strict";
import { initDb } from "../src/db/index.js";
import { setSetting } from "../src/services/settings.js";
import { setAntigravityAcpWorkerLoaderForTests } from "../src/services/antigravityAcp/workers.js";
import { acquirePooledAcpClient, drainPool, releasePooledAcpClient, resetAntigravityAcpPoolForTests, setAntigravityAcpPoolClientFactoryForTests, isAntigravityAcpPoolEnabled, findPooledAcpSession, rememberPooledAcpSession, invalidatePooledAcpSession, hashPooledAcpValue } from "../src/services/antigravityAcp/pool.js";
import { openAcpSession } from "../src/services/antigravityAcp/session.js";

const accountA = "a".repeat(32), accountB = "b".repeat(32);
function client() {
  return { cwd: "/tmp", closeCount: 0, initialize: async () => ({ protocolVersion: 1 }), close() { this.closeCount++; }, onClose() { return () => {}; } };
}
async function setup() {
  await resetAntigravityAcpPoolForTests();
  initDb(":memory:");
  setSetting("antigravity.pool.enabled", "1");
  setAntigravityAcpWorkerLoaderForTests(async () => [
    { workerId: "worker-a", launcher: "/nonexistent/a", isolatedHome: "/a" },
    { workerId: "worker-b", launcher: "/nonexistent/b", isolatedHome: "/b" },
  ]);
}

test("pool is enabled by default and supports explicit opt-out", async () => {
  await setup();
  assert.equal(isAntigravityAcpPoolEnabled(), true);
  setSetting("antigravity.pool.enabled", "0");
  assert.equal(isAntigravityAcpPoolEnabled(), false);
  setSetting("antigravity.pool.enabled", "1");
  const previous = process.env.ZENITH_AGY_POOL_ENABLED;
  process.env.ZENITH_AGY_POOL_ENABLED = "0";
  assert.equal(isAntigravityAcpPoolEnabled(), false);
  if (previous === undefined) delete process.env.ZENITH_AGY_POOL_ENABLED;
  else process.env.ZENITH_AGY_POOL_ENABLED = previous;
});

test("session reuse requires header/body identity and sends only the delta after a matching prefix", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  const firstMessages = [{ role: "user", content: "one" }];
  const session = { session: { sessionId: "s1" }, clientSessionKey: "conversation-1", clientSessionSource: "header", requestedModel: "flash", requestedEffort: null, systemPromptHash: hashPooledAcpValue("system"), messageHashes: firstMessages.map(hashPooledAcpValue), assistantHash: hashPooledAcpValue({ role: "assistant", content: "answer" }) };
  rememberPooledAcpSession(lease.entry, { key: "session-key", ...session });
  const match = findPooledAcpSession(lease.entry, { clientSession: { key: "conversation-1", source: "header" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: hashPooledAcpValue("system"), messages: [...firstMessages, { role: "assistant", content: "answer" }, { role: "user", content: "two" }] });
  assert.equal(match.session.sessionId, "s1");
  assert.equal(match.matchedPrefixLen, 2);
  assert.equal(findPooledAcpSession(lease.entry, { clientSession: { key: "key", source: "apikey" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: hashPooledAcpValue("system"), messages: firstMessages }), null);
  assert.equal(findPooledAcpSession(lease.entry, { clientSession: { key: "conversation-1", source: null }, requestedModel: "flash", requestedEffort: null, systemPromptHash: hashPooledAcpValue("system"), messages: firstMessages }), null);
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("apikey and anonymous sessions require an assistant boundary before reusing and return only the next delta", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  const firstMessages = [{ role: "user", content: "Hi" }];
  const common = { session: { sessionId: "apikey-s1" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messageHashes: firstMessages.map(hashPooledAcpValue), assistantText: "Hello", assistantToolCalls: [] };
  rememberPooledAcpSession(lease.entry, { key: "apikey-session", ...common, clientSessionKey: "apikey:key-1", clientSessionSource: "apikey" });
  rememberPooledAcpSession(lease.entry, { key: "anonymous-session", ...common, session: { sessionId: "anonymous-s1" }, clientSessionKey: "anonymous", clientSessionSource: null });
  for (const clientSession of [{ key: "apikey:key-1", source: "apikey" }, { key: null, source: null }]) {
    const match = findPooledAcpSession(lease.entry, { clientSession, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messages: [...firstMessages, { role: "assistant", content: "Hello" }, { role: "user", content: "next" }] });
    assert.ok(match);
    assert.equal(match.matchedPrefixLen, 2);
    assert.deepEqual(match.session.sessionId, clientSession.source === "apikey" ? "apikey-s1" : "anonymous-s1");
  }
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("assistant boundary matching tolerates harmless whitespace and CRLF drift", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  const firstMessages = [{ role: "user", content: "Hi" }];
  rememberPooledAcpSession(lease.entry, { key: "session-whitespace", session: { sessionId: "s-whitespace" }, clientSessionKey: "apikey:key-1", clientSessionSource: "apikey", requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messageHashes: firstMessages.map(hashPooledAcpValue), assistantText: "First line\nSecond line", assistantToolCalls: [] });
  const match = findPooledAcpSession(lease.entry, { clientSession: { key: "apikey:key-1", source: "apikey" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messages: [...firstMessages, { role: "assistant", content: "  First line\r\n  Second line  \n" }, { role: "user", content: "next" }] });
  assert.ok(match);
  assert.equal(match.matchedPrefixLen, 2);
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("same initial prompt on an API key never crosses a conversation without a matching assistant reply", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  const firstMessages = [{ role: "user", content: "Hi" }];
  rememberPooledAcpSession(lease.entry, { key: "session-a", session: { sessionId: "s-a" }, clientSessionKey: "apikey:key-1", clientSessionSource: "apikey", requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messageHashes: firstMessages.map(hashPooledAcpValue), assistantText: "answer-a", assistantToolCalls: [] });
  const match = findPooledAcpSession(lease.entry, { clientSession: { key: "apikey:key-1", source: "apikey" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messages: [...firstMessages, { role: "assistant", content: "answer-b" }, { role: "user", content: "next" }] });
  assert.equal(match, null);
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("tool-call assistant boundaries ignore IDs and null versus empty content", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  const firstMessages = [{ role: "user", content: "Use the tool" }];
  rememberPooledAcpSession(lease.entry, { key: "tool-session", session: { sessionId: "tool-s1" }, clientSessionKey: "apikey:key-1", clientSessionSource: "apikey", requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messageHashes: firstMessages.map(hashPooledAcpValue), assistantText: "", assistantToolCalls: [{ name: "lookup", arguments: '{"count":1,"query":"value"}' }] });
  const match = findPooledAcpSession(lease.entry, { clientSession: { key: "apikey:key-1", source: "apikey" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messages: [...firstMessages, { role: "assistant", content: null, tool_calls: [{ id: "client-id", type: "function", function: { name: "lookup", arguments: '{"query":"value","count":1}' } }] }, { role: "tool", tool_call_id: "client-id", content: "result" }] });
  assert.ok(match);
  assert.equal(match.matchedPrefixLen, 2);
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("model, thinking effort, system prompt, and edited history do not reuse a cached session", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  const messages = [{ role: "user", content: "one" }];
  const promptA = { systemPromptAppend: "tool rules", clientSystemPromptAppend: "<client_instructions>one</client_instructions>" };
  const promptB = { ...promptA, clientSystemPromptAppend: "<client_instructions>two</client_instructions>" };
  rememberPooledAcpSession(lease.entry, { key: "session-key", session: { sessionId: "s1" }, clientSessionKey: "conversation-1", clientSessionSource: "body", requestedModel: "flash", requestedEffort: "medium", systemPromptHash: hashPooledAcpValue(promptA), messageHashes: messages.map(hashPooledAcpValue), assistantHash: null });
  const base = { clientSession: { key: "conversation-1", source: "body" }, systemPromptHash: hashPooledAcpValue(promptA), messages };
  assert.equal(findPooledAcpSession(lease.entry, { ...base, requestedModel: "pro", requestedEffort: "medium" }), null);
  assert.equal(findPooledAcpSession(lease.entry, { ...base, requestedModel: "flash", requestedEffort: "high" }), null);
  assert.equal(findPooledAcpSession(lease.entry, { ...base, requestedModel: "flash", requestedEffort: "medium", systemPromptHash: hashPooledAcpValue(promptB) }), null);
  assert.equal(findPooledAcpSession(lease.entry, { ...base, requestedModel: "flash", requestedEffort: "medium", messages: [{ role: "user", content: "edited" }] }), null);
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("reused session can be invalidated after prompt error or abort", async () => {
  await setup();
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 }, { createClient: async () => client() });
  rememberPooledAcpSession(lease.entry, { key: "session-key", session: { sessionId: "s1" }, clientSessionKey: "conversation-1", clientSessionSource: "header", requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messageHashes: [] });
  assert.ok(findPooledAcpSession(lease.entry, { clientSession: { key: "conversation-1", source: "header" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messages: [] }));
  invalidatePooledAcpSession(lease.entry, "session-key");
  assert.equal(findPooledAcpSession(lease.entry, { clientSession: { key: "conversation-1", source: "header" }, requestedModel: "flash", requestedEffort: null, systemPromptHash: "hash", messages: [] }), null);
  await releasePooledAcpClient(lease);
  await drainPool();
});

test("warm lease reuses initialized process while session state remains caller-owned", async () => {
  await setup();
  const clients = [];
  setAntigravityAcpPoolClientFactoryForTests(async () => { const c = client(); clients.push(c); return c; });
  const profile = { id: accountA, workerId: "worker-a" }, binding = { generation: 1 };
  const first = await acquirePooledAcpClient(profile, binding);
  await releasePooledAcpClient(first);
  const second = await acquirePooledAcpClient(profile, binding);
  assert.equal(first.client, second.client);
  assert.equal(clients.length, 1);
  await releasePooledAcpClient(second);
  await drainPool();
  assert.equal(clients[0].closeCount, 1);
});

test("account and generation form isolated pool keys", async () => {
  await setup();
  let count = 0;
  setAntigravityAcpPoolClientFactoryForTests(async () => { count++; return client(); });
  const a = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 });
  await releasePooledAcpClient(a);
  const otherAccount = await acquirePooledAcpClient({ id: accountB, workerId: "worker-b" }, { generation: 1 });
  await releasePooledAcpClient(otherAccount);
  const newGeneration = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 2 });
  assert.equal(count, 3);
  await releasePooledAcpClient(newGeneration);
  await drainPool(accountA);
  assert.equal(await drainPool(accountB), undefined);
});

test("release after dispatched prompt evicts process; account drain closes remaining clients", async () => {
  await setup();
  let count = 0;
  const clients = [];
  setAntigravityAcpPoolClientFactoryForTests(async () => { count++; const c = client(); clients.push(c); return c; });
  const profile = { id: accountA, workerId: "worker-a" }, binding = { generation: 1 };
  const first = await acquirePooledAcpClient(profile, binding);
  await releasePooledAcpClient(first, { promptDispatched: true, error: new Error("ambiguous") });
  const second = await acquirePooledAcpClient(profile, binding);
  assert.notEqual(first.client, second.client);
  await releasePooledAcpClient(second);
  await drainPool(accountA);
  assert.equal(count, 2);
  assert.ok(clients.every(c => c.closeCount === 1));
});

test("pooled lease captures systemPrompt.append capability and passes _meta on session/new", async () => {
  await setup();
  const newSessionCalls = [];
  setAntigravityAcpPoolClientFactoryForTests(async () => ({
    cwd: "/tmp",
    initialize: async () => ({
      protocolVersion: 1,
      agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } },
    }),
    newSession: async (params) => {
      newSessionCalls.push(params);
      return { sessionId: "pooled-s1" };
    },
    close() {},
    onClose() { return () => {}; },
  }));

  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 });
  assert.equal(lease.supportsSystemPromptAppend, true);

  let applied = false;
  await openAcpSession(lease.client, {
    initialized: true,
    supportsSystemPromptAppend: lease.supportsSystemPromptAppend,
    systemPromptAppend: "Tool rules here",
    onSystemPromptApplied: (v) => { applied = v; },
  });
  assert.equal(applied, true);
  assert.equal(newSessionCalls[0]._meta?.antigravity?.systemPrompt?.append, "Tool rules here");

  await releasePooledAcpClient(lease);
  await drainPool();
});


test("findPooledAcpSession sets matchedPrefixLen past matched assistant turn", async () => {
  await setup();
  const { findPooledAcpSession, rememberPooledAcpSession, hashPooledAcpValue } = await import("../src/services/antigravityAcp/pool.js");
  const client = { cwd: "/tmp", initialize: async () => ({ protocolVersion: 1 }), close() {}, onClose() { return () => {}; } };
  setAntigravityAcpPoolClientFactoryForTests(async () => client);
  const lease = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 });
  const msg1 = { role: "user", content: "hi" };
  const assistantMsg = { role: "assistant", content: "hello there" };
  const msg2 = { role: "user", content: "follow up" };

  rememberPooledAcpSession(lease.entry, {
    key: "k1",
    session: { sessionId: "s1" },
    catalog: { models: [] },
    clientSessionKey: "c1",
    clientSessionSource: null,
    requestedModel: "gemini-3.8-flash",
    requestedEffort: "none",
    systemPromptHash: "sys",
    messageHashes: [hashPooledAcpValue(msg1)],
    assistantText: "hello there",
    assistantToolCalls: [],
    assistantHash: hashPooledAcpValue(assistantMsg),
  });

  const found = findPooledAcpSession(lease.entry, {
    clientSession: { key: "c1" },
    requestedModel: "gemini-3.8-flash",
    requestedEffort: "none",
    systemPromptHash: "sys",
    messages: [msg1, assistantMsg, msg2],
  });
  assert.ok(found);
  assert.equal(found.matchedPrefixLen, 2);

  await releasePooledAcpClient(lease);
  await drainPool();
});

test("pooled session survives worker eviction with needsResume when resume/load is supported", async () => {
  await setup();
  const { findPooledAcpSession, rememberPooledAcpSession, hashPooledAcpValue } = await import("../src/services/antigravityAcp/pool.js");
  let spawns = 0;
  setAntigravityAcpPoolClientFactoryForTests(async () => {
    spawns += 1;
    return {
      cwd: "/tmp",
      initialize: async () => ({
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
      }),
      close() {},
      onClose() { return () => {}; },
    };
  });

  const lease1 = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 });
  assert.equal(lease1.supportsSessionResume, true);
  assert.equal(lease1.supportsSessionLoad, true);
  const msg1 = { role: "user", content: "hi" };
  const assistantMsg = { role: "assistant", content: "hello" };
  const msg2 = { role: "user", content: "next" };
  rememberPooledAcpSession(lease1.entry, {
    key: "k-resume",
    session: { sessionId: "sid-123" },
    catalog: { models: [] },
    clientSessionKey: "c-resume",
    clientSessionSource: "header",
    requestedModel: "gemini-3.8-flash",
    requestedEffort: "none",
    systemPromptHash: "sys",
    messageHashes: [hashPooledAcpValue(msg1)],
    assistantText: "hello",
    assistantToolCalls: [],
    assistantHash: hashPooledAcpValue(assistantMsg),
  });

  await releasePooledAcpClient(lease1, { error: new Error("worker died") });

  const lease2 = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 });
  assert.equal(spawns, 2);
  const found = findPooledAcpSession(lease2.entry, {
    clientSession: { key: "c-resume", source: "header" },
    requestedModel: "gemini-3.8-flash",
    requestedEffort: "none",
    systemPromptHash: "sys",
    messages: [msg1, assistantMsg, msg2],
  });
  assert.ok(found);
  assert.equal(found.sessionId, "sid-123");
  assert.equal(found.needsResume, true);

  await releasePooledAcpClient(lease2);
  await drainPool();

  const lease3 = await acquirePooledAcpClient({ id: accountA, workerId: "worker-a" }, { generation: 1 });
  const afterDrain = findPooledAcpSession(lease3.entry, {
    clientSession: { key: "c-resume", source: "header" },
    requestedModel: "gemini-3.8-flash",
    requestedEffort: "none",
    systemPromptHash: "sys",
    messages: [msg1, assistantMsg, msg2],
  });
  assert.equal(afterDrain, null);
  await releasePooledAcpClient(lease3);
  await drainPool();
});

test("resumeAcpSession prefers resumeSession and falls back to loadSession", async () => {
  const { resumeAcpSession } = await import("../src/services/antigravityAcp/session.js");
  const calls = [];
  const client = {
    cwd: "/tmp",
    resumeSession: async (params) => { calls.push(["resume", params.sessionId]); return { sessionId: params.sessionId, configOptions: [] }; },
    loadSession: async (params) => { calls.push(["load", params.sessionId]); return { sessionId: params.sessionId, configOptions: [] }; },
  };
  const r1 = await resumeAcpSession(client, { sessionId: "s-1", supportsSessionResume: true, supportsSessionLoad: true });
  assert.equal(r1.sessionId, "s-1");
  const r2 = await resumeAcpSession(client, { sessionId: "s-2", supportsSessionResume: false, supportsSessionLoad: true });
  assert.equal(r2.sessionId, "s-2");
  assert.deepEqual(calls, [["resume", "s-1"], ["load", "s-2"]]);
});
