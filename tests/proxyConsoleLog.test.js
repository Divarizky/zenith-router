import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/index.js";
import { initDb, addProxyPool } from "../src/db/index.js";
import { setProxyRotationStrategy, resetProxyRotation } from "../src/services/proxyPools.js";
import { resetOpencodeGate } from "../src/services/opencodeGate.js";
import { setCustomExecutor } from "../src/executors/base.js";
import { clearConsoleLogs, getConsoleLogs } from "../src/services/logger.js";

function okResponse() {
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok from test" } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function requestOpencode() {
  return app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "opencode/glm-5.3-flash-free", messages: [{ role: "user", content: "hi" }] }),
  });
}

test("console log menampilkan [PROXY] saat provider benar-benar lewat proxy", async () => {
  initDb(":memory:");
  resetProxyRotation();
  resetOpencodeGate();

  addProxyPool({ name: "lane-log", url: "http://user:secret@lane-log.local:3128" });
  setProxyRotationStrategy("opencode", "round_robin");
  setCustomExecutor({ async execute() { return okResponse(); } });
  clearConsoleLogs();

  try {
    const res = await requestOpencode();
    assert.equal(res.status, 200);

    const output = getConsoleLogs().join("\n");
    assert.match(output, /\[PROXY\] request_id=\S+ provider=opencode model=\S+ via=lane-log mode=rotation/);
    assert.ok(!output.includes("secret"), "Password proxy tidak boleh muncul di console log");
  } finally {
    setCustomExecutor(null);
  }
});

test("console log tidak menampilkan [PROXY] saat provider berjalan langsung", async () => {
  initDb(":memory:");
  resetProxyRotation();
  resetOpencodeGate();

  setCustomExecutor({ async execute() { return okResponse(); } });
  clearConsoleLogs();

  try {
    const res = await requestOpencode();
    assert.equal(res.status, 200);

    const output = getConsoleLogs().join("\n");
    assert.doesNotMatch(output, /\[PROXY\]/);
  } finally {
    setCustomExecutor(null);
  }
});
