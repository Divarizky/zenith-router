import test from "node:test";
import assert from "node:assert/strict";
import { initDb } from "../src/db/index.js";
import { setSetting } from "../src/services/settings.js";
import { setAntigravityAcpWorkerLoaderForTests } from "../src/services/antigravityAcp/workers.js";
import { acquirePooledAcpClient, drainPool, releasePooledAcpClient, resetAntigravityAcpPoolForTests, setAntigravityAcpPoolClientFactoryForTests } from "../src/services/antigravityAcp/pool.js";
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
