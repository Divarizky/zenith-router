import test from "node:test";
import assert from "node:assert/strict";
import {
  ensureOpencodeBridge,
  setOpencodeBridgeActive,
} from "../src/services/opencodeBridge.js";

test("ensureOpencodeBridge respawns when the active flag outlives its worker", async () => {
  // Simulates a bridge that was started outside this process and has since died:
  // the flag is still set, no managed child is held, and the port no longer answers.
  setOpencodeBridgeActive(true);
  let started = 0;

  const ok = await ensureOpencodeBridge({
    isRunning: async () => false,
    start: async () => {
      started += 1;
      return { ok: true, url: "http://127.0.0.1:20129" };
    },
  });

  assert.equal(ok, true);
  assert.equal(started, 1, "a dead bridge must be respawned instead of trusted");

  setOpencodeBridgeActive(false);
});

test("ensureOpencodeBridge keeps a live external bridge without spawning another", async () => {
  setOpencodeBridgeActive(true);
  let started = 0;

  const ok = await ensureOpencodeBridge({
    isRunning: async () => true,
    start: async () => {
      started += 1;
      return { ok: true, url: "http://127.0.0.1:20129" };
    },
  });

  assert.equal(ok, true);
  assert.equal(started, 0, "a reachable bridge must not be duplicated");

  setOpencodeBridgeActive(false);
});

test("readBridgeHealth melaporkan worker dengan template lama sebagai stale", async () => {
  const { createServer } = await import("node:http");
  const { readBridgeHealth, isStaleBridgeBuild } = await import("../src/services/opencodeBridge.js");
  const { BRIDGE_PROMPT_BUILD } = await import("../src/bridge/opencode-bridge.js");

  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", bridge: "opencode-bun", version: "2.2.5", build: "deadbeefcafe" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const health = await readBridgeHealth(`http://127.0.0.1:${port}`);
    assert.equal(health.running, true);
    assert.equal(health.build, "deadbeefcafe");
    assert.equal(isStaleBridgeBuild(health.build), true, "build berbeda harus dianggap stale");
    assert.equal(isStaleBridgeBuild(BRIDGE_PROMPT_BUILD), false, "build yang sama bukan stale");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // Worker lama belum punya field build: tetap harus terdeteksi stale.
  const legacy = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", bridge: "opencode-bun", version: "2.2.5" }));
  });
  await new Promise((resolve) => legacy.listen(0, "127.0.0.1", resolve));
  const legacyPort = legacy.address().port;
  try {
    const health = await readBridgeHealth(`http://127.0.0.1:${legacyPort}`);
    assert.equal(health.running, true);
    assert.equal(health.build, null);
    assert.equal(isStaleBridgeBuild(health.build), true, "worker tanpa build fingerprint harus dianggap stale");
  } finally {
    await new Promise((resolve) => legacy.close(resolve));
  }
});

test("readBridgeHealth menandai port yang tidak melayani sebagai mati", async () => {
  const { readBridgeHealth } = await import("../src/services/opencodeBridge.js");
  const health = await readBridgeHealth("http://127.0.0.1:9");
  assert.equal(health.running, false);
  assert.equal(health.build, null);
});
