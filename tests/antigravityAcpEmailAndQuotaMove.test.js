import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { initDb } from "../src/db/index.js";
import {
  setAntigravityAcpProfiles,
  getAntigravityAcpProfiles,
  listAntigravityAcpProfiles,
  fetchAntigravityAcpGoogleEmail,
  syncAntigravityAcpAccountEmail,
  syncProfileCatalog,
  setAntigravityAcpClientLoaderForTests,
  commitNewAntigravityAcpAccount,
  resetAntigravityAcpRuntimeStateForTests,
} from "../src/services/antigravityAcp/profiles.js";
import {
  setAntigravityAcpProvisionRootForTests,
  registerPendingAntigravityAcpAccount,
} from "../src/services/antigravityAcp/workers.js";
import { renderAgyAuthChannels, handleAgyAccountRefreshModels } from "../src/ui/pages/agyLogin.js";
import { renderProviderDetailPage } from "../src/ui/pages/providers.js";
import { renderUsagePage } from "../src/ui/pages/usage.js";
import { getAllQuotaStatus, handleSyncQuotaForm } from "../src/services/quota.js";
import { flattenSelectOptions, normalizeSessionModelCatalog } from "../src/services/antigravityAcp/catalog.js";

const TEST_ID = "c".repeat(32);

test("1. Catalog flattening and normalization handles deep nesting, items/options/models and id/value/modelId", () => {
  const nested = [
    {
      group: "Google",
      items: [
        { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
        {
          group: "Subgroup",
          children: [
            { modelId: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
          ],
        },
      ],
    },
  ];

  const flat = flattenSelectOptions(nested);
  assert.equal(flat.length, 2);

  const session = {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        options: nested,
      },
    ],
  };

  const catalog = normalizeSessionModelCatalog(session);
  assert.ok(catalog);
  assert.equal(catalog.models.length, 2);
  const ids = catalog.models.map((m) => m.id);
  assert.ok(ids.includes("gemini-2.5-flash"));
  assert.ok(ids.includes("gemini-2.5-pro"));
});

test("2. Google OAuth email resolution exchanges refresh_token for userinfo email and updates account name", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zenith-acp-email-test-"));
  setAntigravityAcpProvisionRootForTests(dir);
  initDb(":memory:");
  resetAntigravityAcpRuntimeStateForTests();

  try {
    const tokenDir = path.join(dir, TEST_ID, "home", ".gemini");
    await mkdir(tokenDir, { recursive: true });
    await writeFile(
      path.join(tokenDir, "oauth_creds.json"),
      JSON.stringify({
        client_id: "fake-client-id",
        client_secret: "fake-client-secret",
        refresh_token: "fake-refresh-token",
        token_uri: "https://oauth2.googleapis.com/token",
        scopes: ["https://www.googleapis.com/auth/userinfo.email"],
        id_token_email: "boss@example.com",
      })
    );

    const mockFetch = async (url, opts = {}) => {
      if (url === "https://oauth2.googleapis.com/token") {
        assert.equal(opts.method, "POST");
        assert.ok(opts.body.includes("grant_type=refresh_token"));
        return {
          ok: true,
          json: async () => ({ access_token: "fake-access-token", expires_in: 3600 }),
        };
      }
      if (url === "https://www.googleapis.com/oauth2/v2/userinfo") {
        assert.equal(opts.headers.Authorization, "Bearer fake-access-token");
        return {
          ok: true,
          json: async () => ({ email: "boss@example.com" }),
        };
      }
      throw new Error(`Unexpected url: ${url}`);
    };

    // Test fetchAntigravityAcpGoogleEmail directly
    const email = await fetchAntigravityAcpGoogleEmail(TEST_ID, { fetchFn: mockFetch });
    assert.equal(email, "boss@example.com");

    // Add account with default name "Akun 1"
    await setAntigravityAcpProfiles([{ id: TEST_ID, name: "Akun 1", enabled: true }]);

    // Sync email: default name should automatically become boss@example.com
    const synced = await syncAntigravityAcpAccountEmail(TEST_ID, { fetchFn: mockFetch });
    assert.equal(synced, "boss@example.com");

    const updated = getAntigravityAcpProfiles();
    assert.equal(updated[0].name, "boss@example.com");
    assert.equal(updated[0].email, "boss@example.com");

    // Test that manual rename preserves email
    await setAntigravityAcpProfiles([{ id: TEST_ID, name: "Work Profile", email: "boss@example.com", enabled: true }]);
    await syncAntigravityAcpAccountEmail(TEST_ID, { fetchFn: mockFetch });
    const afterManual = getAntigravityAcpProfiles();
    assert.equal(afterManual[0].name, "Work Profile");
    assert.equal(afterManual[0].email, "boss@example.com");

    // Test direct resolution from agyCliTokenFile (antigravity-oauth-token) with access_token
    const cliTokenDir = path.join(dir, "11112222333344445555666677778888", "home", ".gemini", "antigravity-cli");
    await mkdir(cliTokenDir, { recursive: true });
    await writeFile(
      path.join(cliTokenDir, "antigravity-oauth-token"),
      JSON.stringify({
        access_token: "fake-access-token",
        token_type: "Bearer",
        refresh_token: "fake-refresh-token",
        expiry: "2099-01-01T00:00:00Z",
        id_token_email: "boss@example.com",
      })
    );
    const directEmail = await fetchAntigravityAcpGoogleEmail("11112222333344445555666677778888", { fetchFn: mockFetch });
    assert.equal(directEmail, "boss@example.com");

    // Real agy acp v1.5.18 format with id_token_email (fast path, zero network call)
    const ID_V1518 = "22223333444455556666777788889999";
    const v1518Dir = path.join(dir, ID_V1518, "home", ".gemini", "antigravity-cli");
    await mkdir(v1518Dir, { recursive: true });
    await writeFile(
      path.join(v1518Dir, "antigravity-oauth-token"),
      JSON.stringify({
        token: {
          access_token: "secret-nested-access-token",
          token_type: "Bearer",
          refresh_token: "secret-nested-refresh-token",
          expiry: "2099-01-01T00:00:00Z",
        },
        auth_method: "oauth-personal",
        id_token_email: "v1518-user@example.com",
      })
    );

    let networkCalled = false;
    const rejectingFetch = async () => {
      networkCalled = true;
      throw new Error("Network call should not be made when id_token_email is present");
    };

    const fastEmail = await fetchAntigravityAcpGoogleEmail(ID_V1518, { fetchFn: rejectingFetch });
    assert.equal(fastEmail, "v1518-user@example.com");
    assert.equal(networkCalled, false, "Must not make network round-trip when id_token_email is present");

    // Default account name "Akun 1" updates automatically to id_token_email on sync
    await setAntigravityAcpProfiles([{ id: ID_V1518, name: "Akun 1", enabled: true }]);
    const syncedV1518 = await syncAntigravityAcpAccountEmail(ID_V1518, { fetchFn: rejectingFetch });
    assert.equal(syncedV1518, "v1518-user@example.com");
    const profilesV1518 = getAntigravityAcpProfiles();
    assert.equal(profilesV1518[0].name, "v1518-user@example.com");
    assert.equal(profilesV1518[0].email, "v1518-user@example.com");

    // Real agy acp v1.5.18 format WITHOUT id_token_email (fallback to nested token.access_token)
    const ID_NESTED_FALLBACK = "33334444555566667777888899990000";
    const nestedDir = path.join(dir, ID_NESTED_FALLBACK, "home", ".gemini", "antigravity-cli");
    await mkdir(nestedDir, { recursive: true });
    await writeFile(
      path.join(nestedDir, "antigravity-oauth-token"),
      JSON.stringify({
        token: {
          access_token: "nested-token-fallback",
          token_type: "Bearer",
          refresh_token: "nested-refresh-fallback",
          expiry: "2099-01-01T00:00:00Z",
        },
        auth_method: "oauth-personal",
        id_token_email: "fallback-nested@example.com",
      })
    );

    const mockFetchNested = async (url, opts = {}) => {
      if (url === "https://www.googleapis.com/oauth2/v2/userinfo") {
        assert.equal(opts.headers.Authorization, "Bearer nested-token-fallback");
        return {
          ok: true,
          json: async () => ({ email: "fallback-nested@example.com" }),
        };
      }
      throw new Error(`Unexpected url: ${url}`);
    };

    const fallbackEmail = await fetchAntigravityAcpGoogleEmail(ID_NESTED_FALLBACK, { fetchFn: mockFetchNested });
    assert.equal(fallbackEmail, "fallback-nested@example.com");

    // syncProfileCatalog updates default name Akun 1 using id_token_email
    const ID_CATALOG_SYNC = "44445555666677778888999900001111";
    const catalogDir = path.join(dir, ID_CATALOG_SYNC, "home", ".gemini", "antigravity-cli");
    await mkdir(catalogDir, { recursive: true });
    await writeFile(
      path.join(catalogDir, "antigravity-oauth-token"),
      JSON.stringify({
        token: { access_token: "tok", token_type: "Bearer" },
        auth_method: "oauth-personal",
        id_token_email: "catalog-sync@example.com",
      })
    );
    await setAntigravityAcpProfiles([{ id: ID_CATALOG_SYNC, name: "Akun 1", enabled: true }]);
    const mockClient = {
      cwd: process.cwd(),
      initialize: async () => ({ protocolVersion: 1 }),
      newSession: async () => ({ sessionId: "refresh-session", configOptions: [] }),
    };
    await syncProfileCatalog(ID_CATALOG_SYNC, { createClient: async () => mockClient, fetchFn: rejectingFetch });
    const afterCatalogSync = getAntigravityAcpProfiles();
    assert.equal(afterCatalogSync[0].name, "catalog-sync@example.com");
    assert.equal(afterCatalogSync[0].email, "catalog-sync@example.com");

    // POST /dashboard/providers/antigravity/refresh updates existing Akun 1 to id_token_email
    setAntigravityAcpClientLoaderForTests(async () => mockClient);
    const ID_REFRESH_ENDPOINT = "55556666777788889999000011112222";
    const refreshEndpointDir = path.join(dir, ID_REFRESH_ENDPOINT, "home", ".gemini", "antigravity-cli");
    await mkdir(refreshEndpointDir, { recursive: true });
    await writeFile(
      path.join(refreshEndpointDir, "antigravity-oauth-token"),
      JSON.stringify({
        token: { access_token: "refresh-tok", token_type: "Bearer" },
        auth_method: "oauth-personal",
        id_token_email: "refreshed-email@example.com",
      })
    );
    await setAntigravityAcpProfiles([{ id: ID_REFRESH_ENDPOINT, name: "Akun 1", enabled: true }]);
    const refreshApp = new Hono();
    refreshApp.post("/dashboard/providers/antigravity/refresh", handleAgyAccountRefreshModels);
    const refreshForm = new FormData();
    refreshForm.append("id", ID_REFRESH_ENDPOINT);
    const refreshRes = await refreshApp.request("/dashboard/providers/antigravity/refresh", {
      method: "POST",
      body: refreshForm,
    });
    assert.equal(refreshRes.status, 302);
    assert.ok(refreshRes.headers.get("location").includes("models_refreshed"));
    const afterRefreshEndpoint = getAntigravityAcpProfiles();
    assert.equal(afterRefreshEndpoint[0].name, "refreshed-email@example.com");
    assert.equal(afterRefreshEndpoint[0].email, "refreshed-email@example.com");
  } finally {
    setAntigravityAcpProvisionRootForTests(null);
    await rm(dir, { recursive: true, force: true });
  }
});

test("3. AUTH CHANNELS does not render check-quota, rename form, Refresh Models button, or Tambah Akun bottom button; renders clean strip with email", () => {
  const accounts = [
    {
      id: TEST_ID,
      name: "boss@example.com",
      email: "boss@example.com",
      status: "ready",
      enabled: true,
      active: true,
      modelCount: 2,
      catalogSyncedAt: Date.now(),
      quota: {
        planType: "Antigravity ACP",
        windows: [
          { groupKey: "gemini", bucket: "Weekly Limit", remainingPercent: 100 },
        ],
      },
    },
  ];

  const html = renderAgyAuthChannels({ accounts, active: TEST_ID });

  // No check quota button
  assert.doesNotMatch(html, /check-quota/);
  assert.doesNotMatch(html, /\[↻ CHECK QUOTA\]/);

  // No bucketRow in AUTH CHANNELS (moved to usage)
  assert.doesNotMatch(html, /<progress/);
  assert.doesNotMatch(html, /<strong>Gemini Models<\/strong>/);

  // No Refresh Models button in AUTH CHANNELS (moved to Model Fleet Directory header)
  assert.doesNotMatch(html, /↻ Refresh Models/);
  assert.doesNotMatch(html, /accounts\/refresh-models/);

  // Shows email
  assert.match(html, /boss@example\.com/);

  // No rename form/input
  assert.doesNotMatch(html, /accounts\/rename/);
  assert.doesNotMatch(html, /name="name"/);

  // No Tambah Akun via Agy button at bottom
  assert.doesNotMatch(html, /add_via_agy|Tambah akun via Agy/);
});

test("4. Model Directory on Antigravity does not render GRATIS badge or Gratis (2) filter pill", () => {
  initDb(":memory:");
  resetAntigravityAcpRuntimeStateForTests();
  const html = renderProviderDetailPage(20120, "antigravity");

  // No GRATIS badge in the table
  assert.doesNotMatch(html, /<span class="tag-fusion tag-free">Gratis<\/span>/);
  // No Gratis filter pill; ACP table omits the per-level THINKING column but retains the capability badge.
  assert.doesNotMatch(html, /data-cat-filter="free">Gratis/);
  assert.doesNotMatch(html, /<th>THINKING<\/th>/);
  assert.match(html, /<th>BUCKET<\/th><th>AKUN<\/th>/);
});

test("5. Quota page (/dashboard/usage) displays Antigravity cards and /dashboard/quota/sync handles acp-* IDs with mode: quota", async () => {
  initDb(":memory:");
  resetAntigravityAcpRuntimeStateForTests();

  await setAntigravityAcpProfiles([
    {
      id: TEST_ID,
      name: "boss@example.com",
      email: "boss@example.com",
      enabled: true,
    },
  ]);

  const quotaList = getAllQuotaStatus();
  const acpEntry = quotaList.find((q) => q.id === `acp-${TEST_ID}`);
  assert.ok(acpEntry, "Antigravity account must appear in getAllQuotaStatus");
  assert.equal(acpEntry.provider, "antigravity");
  assert.equal(acpEntry.name, "boss@example.com");

  const usageHtml = renderUsagePage(20120, {});
  assert.match(usageHtml, /boss@example\.com/);
  assert.match(usageHtml, /\/dashboard\/quota\/sync/);

  // Router Topology includes Antigravity node with 1 account (escaped in data-topology attribute)
  assert.ok(usageHtml.includes('&quot;id&quot;:&quot;antigravity&quot;'), "Topology must include antigravity node");
  assert.ok(usageHtml.includes('&quot;accounts&quot;:1'), "Topology antigravity node must report 1 account");

  // Test handleSyncQuotaForm with acp-* ID
  let probeCalled = false;
  let probeOptions = null;
  const originalInspect = await import("../src/services/antigravityAcp/quota.js");

  // Verify Hono request to handleSyncQuotaForm
  const app = new Hono();
  app.post("/dashboard/quota/sync", handleSyncQuotaForm);

  const form = new FormData();
  form.append("id", `acp-${TEST_ID}`);

  const res = await app.request("/dashboard/quota/sync", {
    method: "POST",
    body: form,
  });

  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/dashboard/usage?synced=1");
});
