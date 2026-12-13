import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/index.js";
import { initDb, addConnection } from "../src/db/index.js";
import { getAvailableModels, getProvider, getProviderModels } from "../src/providers/index.js";
import { getModelSyncState, listSyncedModels } from "../src/services/modelOverrides.js";
import { getCodexCliVersion, refreshCodexCliVersion, syncCodexCatalog, syncCodexModels } from "../src/services/codexModelSync.js";
import { refreshProviderCatalog } from "../src/services/modelSync.js";
import { saveOAuthConnection } from "../src/services/oauth/flows.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const creds = { access_token: "mock-value", account_id: "account-2" };

test("Codex login discovers models with the new account credentials", async (t) => {
  initDb(":memory:");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let request;
  let done;
  const called = new Promise((resolve) => { done = resolve; });
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), ...init };
    done();
    return json({ models: [
      { slug: "gpt-new", display_name: "GPT New", visibility: "list" },
      { slug: "internal", visibility: "hide" },
    ] });
  };
  const connection = saveOAuthConnection("codex", { ...creds, extra: { account_id: creds.account_id } });
  assert.ok(connection.id);
  await called;
  for (let i = 0; i < 20 && !listSyncedModels("codex").length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match(request.url, /\/backend-api\/codex\/models\?client_version=/);
  assert.equal(request.headers.get("Authorization"), "Bearer mock-value");
  assert.equal(request.headers.get("chatgpt-account-id"), "account-2");
  assert.equal(request.headers.get("Accept"), "application/json");
  assert.ok(getProviderModels(getProvider("codex")).some((m) => m.id === "gpt-new"));
  assert.ok(getAvailableModels().some((m) => m.id === "cx/gpt-new"));
  assert.ok(!listSyncedModels("codex").some((m) => m.model_id === "internal"));
});

test("Codex discovery keeps previously synced models when a later sync fails or returns empty", async (t) => {
  initDb(":memory:");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const connection = addConnection({ provider: "codex", name: "test", auth_type: "oauth", credentials: creds });
  globalThis.fetch = async () => json({ models: [{ slug: "first" }] });
  await syncCodexModels(connection);
  globalThis.fetch = async () => json({ models: [{ slug: "second" }] });
  await syncCodexModels(connection);
  globalThis.fetch = async () => json({}, 500);
  await syncCodexModels(connection);
  globalThis.fetch = async () => json({ models: [] });
  await syncCodexModels(connection);
  assert.deepEqual(listSyncedModels("codex").map((m) => m.model_id).sort(), ["first", "second"]);
});

test("Codex login tetap berhasil ketika discovery gagal, dan koneksi tetap tersimpan", async (t) => {
  initDb(":memory:");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let attempted;
  const discoveryAttempted = new Promise((resolve) => { attempted = resolve; });
  // A 200 with a non-JSON body makes response.json() throw inside syncCodexModels.
  globalThis.fetch = async () => { attempted(); return new Response("<html>not json</html>", { status: 200 }); };
  const connection = saveOAuthConnection("codex", { ...creds, extra: { account_id: creds.account_id } });
  assert.ok(connection.id, "login menghasilkan koneksi meski discovery gagal");
  await discoveryAttempted;
  // Sync runs fire-and-forget; yield until its rejection has been caught by the login flow.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(listSyncedModels("codex"), [], "tidak ada model sinkron dari discovery yang gagal");
});

test("Codex sync membuat id model tanpa suffix menjadi cx/ dengan thinking levels xhigh dan max", async (t) => {
  initDb(":memory:");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const connection = addConnection({ provider: "codex", name: "test", auth_type: "oauth", credentials: creds });
  globalThis.fetch = async () => json({ models: [{ slug: "gpt-6" }, { slug: "gpt-5.6" }, { slug: "gpt-5.5" }] });
  await syncCodexModels(connection);
  const byId = Object.fromEntries(getAvailableModels({ all: true }).map((m) => [m.id, m]));
  assert.deepEqual(byId["cx/gpt-6"]?.thinking_levels, ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(byId["cx/gpt-5.6"]?.thinking_levels, ["low", "medium", "high", "xhigh", "max"]);
  // gpt-5.5 also exists in the builtin catalog, so the sync result is checked directly.
  assert.ok(listSyncedModels("codex").some((m) => m.model_id === "gpt-5.5"), "gpt-5.5 harus tersinkron");
  assert.equal(byId["cx/gpt-5.5"].thinking_levels, undefined);
});

test("Detail provider codex menampilkan Sinkron Sekarang dan POST sync memperbarui katalog", async (t) => {
  initDb(":memory:");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });

  const detailHtml = await (await app.request("/dashboard/providers/codex")).text();
  assert.ok(detailHtml.includes("Sinkron Sekarang"), "tombol Sinkron Sekarang harus tampil di detail Codex");
  assert.ok(detailHtml.includes("Katalog model disinkron otomatis"), "ringkasan sinkron katalog harus tampil");

  // Tanpa akun aktif: gagal dengan no_account dan tercatat di model_sync_state.
  const noAccRes = await app.request("/dashboard/providers/models/sync", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "provider=codex",
  });
  assert.equal(noAccRes.status, 302);
  assert.match(noAccRes.headers.get("location") || "", /sync=no_account/);
  assert.equal(getModelSyncState("codex")?.ok, 0);

  // Dengan akun aktif: sinkron menambahkan model baru, menghapus model synced lama yg hilang, dan menyembunyikan builtin yang retired.
  const conn = addConnection({ provider: "codex", name: "test", auth_type: "oauth", credentials: creds });
  globalThis.fetch = async () => json({ models: [{ slug: "gpt-stale" }, { slug: "gpt-5.5" }] });
  await syncCodexModels(conn);
  assert.ok(listSyncedModels("codex").some((m) => m.model_id === "gpt-stale"));

  globalThis.fetch = async () => json({ models: [{ slug: "gpt-latest", display_name: "GPT Latest" }, { slug: "gpt-5.5" }] });
  const syncRes = await app.request("/dashboard/providers/models/sync", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "provider=codex",
  });
  assert.equal(syncRes.status, 302);
  assert.match(syncRes.headers.get("location") || "", /sync=refreshed/);

  const ids = getProviderModels(getProvider("codex")).map((m) => m.id);
  assert.ok(ids.includes("gpt-latest"), "model terbaru harus muncul");
  assert.ok(ids.includes("gpt-5.5"), "model yang masih ada tetap tampil");
  assert.ok(!ids.includes("gpt-stale"), "model synced yang sudah dihapus provider harus hilang");
  assert.ok(!ids.includes("gpt-6.1-sol"), "model builtin yang sudah tidak ada di provider harus disembunyikan");
  assert.equal(getModelSyncState("codex")?.ok, 1);

  // Jika upstream gagal pada sinkron berikutnya, katalog terakhir tetap dipertahankan.
  globalThis.fetch = async () => json({}, 500);
  const failed = await refreshProviderCatalog("codex");
  assert.equal(failed.code, "upstream_error");
  assert.ok(getProviderModels(getProvider("codex")).some((m) => m.id === "gpt-latest"));
});

test("Codex CLI version otomatis mengambil versi terbaru dari npm dan mendukung env override", async (t) => {
  initDb(":memory:");
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env.ZENITH_CODEX_CLI_VERSION;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalEnv === undefined) delete process.env.ZENITH_CODEX_CLI_VERSION;
    else process.env.ZENITH_CODEX_CLI_VERSION = originalEnv;
  });

  delete process.env.ZENITH_CODEX_CLI_VERSION;
  addConnection({ provider: "codex", name: "test", auth_type: "oauth", credentials: creds });

  let modelReq;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("registry.npmjs.org/@openai/codex/latest")) {
      return json({ version: "0.210.0" });
    }
    modelReq = { url: u, headers: init?.headers };
    return json({ models: [{ slug: "gpt-6.3-astra", display_name: "GPT 6.3 Astra" }] });
  };

  const res = await syncCodexCatalog();
  assert.equal(res.ok, true);
  assert.equal(getCodexCliVersion(), "0.210.0");
  assert.match(modelReq.url, /client_version=0\.210\.0/);
  assert.equal(modelReq.headers.get("User-Agent"), "codex_cli_rs/0.210.0");
  assert.equal(modelReq.headers.get("version"), "0.210.0");
  assert.ok(listSyncedModels("codex").some((m) => m.model_id === "gpt-6.3-astra"));

  // Env override mengambil prioritas tertinggi tanpa perlu fetch.
  process.env.ZENITH_CODEX_CLI_VERSION = "0.250.0";
  assert.equal(await refreshCodexCliVersion({ force: true }), "0.250.0");
  assert.equal(getCodexCliVersion(), "0.250.0");
});
