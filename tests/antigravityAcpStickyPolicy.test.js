import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { initDb } from "../src/db/index.js";
import { resetAntigravityAcpRuntimeStateForTests, setAntigravityAcpProfiles, markAntigravityAcpAccountLimited, setAntigravityAcpClockForTests } from "../src/services/antigravityAcp/profiles.js";
import { setAntigravityAcpProvisionRootForTests } from "../src/services/antigravityAcp/workers.js";
import { getActiveAntigravityAcpAccountId, isAutoSwitchEnabled, maybeAutoSwitchOnLimit, resetAntigravityAcpPolicyForTests, setActiveAntigravityAcpAccount, setAutoSwitch, setAntigravityAcpPolicyClockForTests } from "../src/services/antigravityAcp/policy.js";

test("ACP policy defaults auto-switch off, requires acknowledgement, and persists sticky active selection", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "acp-policy-"));
  await initDb(path.join(dir, "db.sqlite"));
  setAntigravityAcpProvisionRootForTests(dir);
  resetAntigravityAcpRuntimeStateForTests(); resetAntigravityAcpPolicyForTests();
  await setAntigravityAcpProfiles([
    { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "A", enabled: true },
    { id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "B", enabled: true },
  ]);
  for (const id of ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]) {
    const login = path.join(dir, id, "home", ".gemini", "antigravity-acp");
    await mkdir(login, { recursive: true }); await writeFile(path.join(login, "acp_token.json"), "x");
  }
  t.after(async () => { resetAntigravityAcpRuntimeStateForTests(); resetAntigravityAcpPolicyForTests(); setAntigravityAcpProvisionRootForTests(null); await rm(dir, { recursive: true, force: true }); });
  assert.equal(isAutoSwitchEnabled(), false);
  assert.equal(setAutoSwitch(true), false);
  assert.equal(isAutoSwitchEnabled(), false);
  assert.equal(setAutoSwitch(true, { acknowledged: true }), true);
  assert.equal(isAutoSwitchEnabled(), true);
  const a = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", b = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  assert.equal(setActiveAntigravityAcpAccount(a), true);
  assert.equal(getActiveAntigravityAcpAccountId(), a);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: a, bucket: "gemini", resetAt: Date.now() + 3600000 }).switched, true);
  assert.equal(getActiveAntigravityAcpAccountId(), b);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: a, bucket: "gemini", resetAt: Date.now() + 3600000 }).switched, false);
  assert.equal(getActiveAntigravityAcpAccountId(), b);
  assert.equal(setActiveAntigravityAcpAccount(a), true);
  assert.equal(markAntigravityAcpAccountLimited(b, Date.now() + 3600000, "gemini"), true);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: a, bucket: "gemini", resetAt: Date.now() + 3600000 }).switched, false);
  assert.equal(getActiveAntigravityAcpAccountId(), a);
  assert.equal(setActiveAntigravityAcpAccount(b), true);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: b, bucket: "claude_gpt", resetAt: Date.now() + 3600000 }).switched, true);
  assert.equal(getActiveAntigravityAcpAccountId(), a);
  setAntigravityAcpPolicyClockForTests(() => 1000);
  assert.equal(setActiveAntigravityAcpAccount(b), true);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: b, bucket: "expiry_test", resetAt: 2000 }).switched, true);
  assert.equal(getActiveAntigravityAcpAccountId(), a);
  assert.equal(setActiveAntigravityAcpAccount(b), true);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: b, bucket: "expiry_test", resetAt: 2500 }).switched, false);
  setAntigravityAcpPolicyClockForTests(() => 3000);
  assert.equal(setActiveAntigravityAcpAccount(b), true);
  assert.equal(maybeAutoSwitchOnLimit({ accountId: b, bucket: "expiry_test", resetAt: 6000 }).switched, true);
  assert.equal(getActiveAntigravityAcpAccountId(), a);
});

test("ACP policy ignores stale in-flight limits after manual active-account change", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "acp-policy-stale-"));
  await initDb(path.join(dir, "db.sqlite"));
  setAntigravityAcpProvisionRootForTests(dir);
  resetAntigravityAcpRuntimeStateForTests(); resetAntigravityAcpPolicyForTests();
  const a = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", b = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  await setAntigravityAcpProfiles([{ id: a, name: "A", enabled: true }, { id: b, name: "B", enabled: true }]);
  t.after(async () => { resetAntigravityAcpRuntimeStateForTests(); resetAntigravityAcpPolicyForTests(); setAntigravityAcpProvisionRootForTests(null); await rm(dir, { recursive: true, force: true }); });
  assert.equal(setAutoSwitch(true, { acknowledged: true }), true);
  assert.equal(setActiveAntigravityAcpAccount(a), true);
  assert.equal(setActiveAntigravityAcpAccount(b), true);
  assert.deepEqual(maybeAutoSwitchOnLimit({ accountId: a, bucket: "gemini", resetAt: Date.now() + 3600000 }), { switched: false, to: null });
  assert.equal(getActiveAntigravityAcpAccountId(), b);
});
