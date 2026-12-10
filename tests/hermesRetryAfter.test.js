import test from "node:test";
import assert from "node:assert";
import { app } from "../src/index.js";
import { initDb, addConnection } from "../src/db/index.js";
import { setCustomExecutor } from "../src/executors/base.js";
import { createCombo } from "../src/services/combos.js";

const TOGETHER_MODEL = "together/meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8";
const GLM_MODEL = "glm/glm-4-flash";
const KEY = process.env.ZENITH_TEST_CREDENTIAL || "test-credential";

function seedChain() {
  initDb(":memory:");
  addConnection({ provider: "together", name: "Together Acc", credentials: { ["api_key"]: KEY } });
  addConnection({ provider: "glm", name: "GLM Acc", credentials: { ["api_key"]: KEY } });
  return createCombo({ name: "ratelimit-chain", models: [TOGETHER_MODEL, GLM_MODEL] });
}

function rateLimited(headers = {}) {
  return new Response(JSON.stringify({ error: { message: "rate limit reached", type: "rate_limit_error" } }), {
    status: 429,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function alwaysRateLimited(headers = {}) {
  setCustomExecutor({
    async execute() {
      return rateLimited(headers);
    },
  });
}

async function chat({ stream, model = "ratelimit-chain" }) {
  return app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "halo" }], ...(stream ? { stream: true } : {}) }),
  });
}

function errorEvent(text) {
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    let payload;
    try {
      payload = JSON.parse(line.slice(6));
    } catch {
      continue;
    }
    if (payload?.error) return payload;
  }
  return null;
}

test("Retry-After numerik dari 429 ikut ke error SSE yang dibaca Hermes", async () => {
  seedChain();
  alwaysRateLimited({ "Retry-After": "120" });
  try {
    const res = await chat({ stream: true });
    assert.strictEqual(res.status, 200, "status stream sudah terkunci 200 saat error datang");
    const payload = errorEvent(await res.text());
    assert.ok(payload, "harus ada event error");
    assert.strictEqual(payload.error.status_code, 503);
    assert.strictEqual(payload.error.retry_after, 120, "Hermes membaca error.retry_after, bukan teks pesan");
  } finally {
    setCustomExecutor(null);
  }
});

test("Retry-After HTTP-date yang valid diubah menjadi detik di error SSE", async () => {
  seedChain();
  const when = new Date(Date.now() + 90_000).toUTCString();
  alwaysRateLimited({ "Retry-After": when });
  try {
    const res = await chat({ stream: true });
    const payload = errorEvent(await res.text());
    assert.ok(payload?.error?.retry_after >= 88 && payload.error.retry_after <= 90, "HTTP-date harus jadi delta detik");
  } finally {
    setCustomExecutor(null);
  }
});

test("429 tanpa Retry-After memakai fallback 60 detik di error SSE", async () => {
  seedChain();
  alwaysRateLimited({});
  try {
    const payload = errorEvent(await chat({ stream: true }).then((res) => res.text()));
    assert.strictEqual(payload?.error?.retry_after, 60);
  } finally {
    setCustomExecutor(null);
  }
});

test("Retry-After invalid jatuh ke fallback 60 detik", async () => {
  seedChain();
  alwaysRateLimited({ "Retry-After": "bukan-angka" });
  try {
    const payload = errorEvent(await chat({ stream: true }).then((res) => res.text()));
    assert.strictEqual(payload?.error?.retry_after, 60);
  } finally {
    setCustomExecutor(null);
  }
});

test("request non-stream dari combo yang habis tetap 503 dengan Retry-After valid", async () => {
  seedChain();
  alwaysRateLimited({ "Retry-After": "120" });
  try {
    const res = await chat({ stream: false });
    assert.strictEqual(res.status, 503);
    assert.strictEqual(res.headers.get("retry-after"), "120");
    const payload = await res.json();
    assert.strictEqual(payload.error.code, "combo_exhausted");
    assert.strictEqual(payload.error.retry_after, 120);
  } finally {
    setCustomExecutor(null);
  }
});

test("request non-stream dari 429 tanpa header tetap mendapat Retry-After 60", async () => {
  seedChain();
  alwaysRateLimited({});
  try {
    const res = await chat({ stream: false });
    assert.strictEqual(res.status, 503);
    assert.strictEqual(res.headers.get("retry-after"), "60");
  } finally {
    setCustomExecutor(null);
  }
});

test("provider tunggal 429 tanpa header mendapat fallback Retry-After 60", async () => {
  initDb(":memory:");
  addConnection({ provider: "together", name: "Together Acc", credentials: { ["api_key"]: KEY } });
  alwaysRateLimited({});
  try {
    const res = await chat({ stream: false, model: TOGETHER_MODEL });
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.get("retry-after"), "60");
  } finally {
    setCustomExecutor(null);
  }
});

test("provider tunggal 429 meneruskan Retry-After numerik valid", async () => {
  initDb(":memory:");
  addConnection({ provider: "together", name: "Together Acc", credentials: { ["api_key"]: KEY } });
  alwaysRateLimited({ "Retry-After": "45" });
  try {
    const res = await chat({ stream: false, model: TOGETHER_MODEL });
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.get("retry-after"), "45");
  } finally {
    setCustomExecutor(null);
  }
});

test("provider tunggal 429 dengan Retry-After invalid diganti fallback 60", async () => {
  initDb(":memory:");
  addConnection({ provider: "together", name: "Together Acc", credentials: { ["api_key"]: KEY } });
  alwaysRateLimited({ "Retry-After": "bukan-angka" });
  try {
    const res = await chat({ stream: false, model: TOGETHER_MODEL });
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.get("retry-after"), "60");
  } finally {
    setCustomExecutor(null);
  }
});
