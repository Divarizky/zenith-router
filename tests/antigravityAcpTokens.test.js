import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { readAccountToken } from "../src/services/antigravityAcp/tokens.js";
import { setAntigravityAcpProvisionRootForTests } from "../src/services/antigravityAcp/workers.js";

const TEST_ID = "00001111222233334444555566667777";

test("readAccountToken handles agyCli, oauth_creds, and legacy formats with security allowlist", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zenith-tokens-test-"));
  setAntigravityAcpProvisionRootForTests(dir);

  try {
    // 1. Invalid account id returns null
    assert.equal(await readAccountToken("invalid"), null);

    // 2. Non-existent tokens return null
    assert.equal(await readAccountToken(TEST_ID), null);

    // 3. Legacy acp_token.json
    const legacyDir = path.join(dir, TEST_ID, "home", ".gemini", "antigravity-acp");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(
      path.join(legacyDir, "acp_token.json"),
      JSON.stringify({
        client_id: "legacy-client",
        client_secret: "legacy-secret",
        refresh_token: "legacy-refresh",
        access_token: "legacy-access",
        token_uri: "https://oauth2.googleapis.com/token",
      })
    );

    const legacyToken = await readAccountToken(TEST_ID);
    assert.ok(legacyToken);
    assert.equal(legacyToken.source, "legacy");
    assert.equal(legacyToken.clientId, "legacy-client");
    assert.equal(legacyToken.clientSecret, "legacy-secret");
    assert.equal(legacyToken.refreshToken, "legacy-refresh");
    assert.equal(legacyToken.accessToken, "legacy-access");
    assert.equal(legacyToken.tokenUri, "https://oauth2.googleapis.com/token");

    // 4. oauth_creds.json overrides legacy
    const oauthCredsFile = path.join(dir, TEST_ID, "home", ".gemini", "oauth_creds.json");
    await writeFile(
      oauthCredsFile,
      JSON.stringify({
        client_id: "creds-client",
        client_secret: "creds-secret",
        refresh_token: "creds-refresh",
        token_uri: "https://oauth2.googleapis.com/token",
      })
    );

    const credsToken = await readAccountToken(TEST_ID);
    assert.ok(credsToken);
    assert.equal(credsToken.source, "oauth_creds");
    assert.equal(credsToken.clientId, "creds-client");
    assert.equal(credsToken.refreshToken, "creds-refresh");

    // 5. agyCli (antigravity-oauth-token) takes highest precedence
    const cliDir = path.join(dir, TEST_ID, "home", ".gemini", "antigravity-cli");
    await mkdir(cliDir, { recursive: true });
    await writeFile(
      path.join(cliDir, "antigravity-oauth-token"),
      JSON.stringify({
        token: {
          access_token: "cli-access",
          refresh_token: "cli-refresh",
          token_type: "Bearer",
          expiry: "2099-01-01T00:00:00Z",
        },
        auth_method: "oauth-personal",
        id_token_email: "cli-user@example.com",
      })
    );

    const cliToken = await readAccountToken(TEST_ID);
    assert.ok(cliToken);
    assert.equal(cliToken.source, "agyCli");
    assert.equal(cliToken.accessToken, "cli-access");
    assert.equal(cliToken.refreshToken, "cli-refresh");
    assert.equal(cliToken.email, "cli-user@example.com");
    assert.equal(cliToken.tokenUri, "https://oauth2.googleapis.com/token");

    // 6. Non-allowlisted token_uri is rejected (file skipped)
    await writeFile(
      path.join(cliDir, "antigravity-oauth-token"),
      JSON.stringify({
        token: {
          access_token: "evil-access",
          token_uri: "https://attacker.com/evil-token",
        },
      })
    );
    // When agyCli has non-allowlisted URI, it skips to oauth_creds
    const fallbackAfterEvil = await readAccountToken(TEST_ID);
    assert.equal(fallbackAfterEvil.source, "oauth_creds");
  } finally {
    setAntigravityAcpProvisionRootForTests(null);
    await rm(dir, { recursive: true, force: true });
  }
});
