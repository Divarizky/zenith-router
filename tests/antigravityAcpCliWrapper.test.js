import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { parseAgyWrapperArgs, resolveAgyWrapperAccount, buildAgyWrapperEnv, runAgyWrapper } from "../src/cli/agyWrapper.js";

const a = { id: "a".repeat(32), name: "Personal", email: "me@example.com", enabled: true };
const b = { id: "b".repeat(32), name: "Work", email: "work@example.com", enabled: true };
function fixture(overrides = {}) {
  const writes = { out: "", err: "", spawned: 0, args: null, opts: null };
  const deps = {
    initDb() {}, getAccounts: () => [a, b], resolveActiveAccount: () => a,
    findAgyBinary: async () => "/usr/bin/agy", accountHasLoginFile: () => true,
    getStatus: () => "ready", buildEnv: () => ({ HOME: "/isolated" }),
    stdout: { write: (s) => { writes.out += s; } }, stderr: { write: (s) => { writes.err += s; } },
    runChild: async (_bin, args, opts) => { writes.spawned += 1; writes.args = args; writes.opts = opts; return 7; },
    ...overrides,
  };
  return { deps, writes };
}

test("resolves active account by default and override by id, email, or name", () => {
  assert.equal(resolveAgyWrapperAccount(null, { getAccounts: () => [a, b], resolveActiveAccount: () => b }), b);
  for (const selector of [b.id, b.email, "work"]) assert.equal(resolveAgyWrapperAccount(selector, { getAccounts: () => [a, b] }), b);
});

test("parses wrapper switches but preserves everything after explicit separator", () => {
  assert.deepEqual(parseAgyWrapperArgs(["--account", "x", "-p", "hello", "--model", "m", "--", "--account", "y"]), {
    accountSelector: "x", listAccounts: false, passthroughArgs: ["-p", "hello", "--model", "m", "--account", "y"],
  });
  assert.equal(parseAgyWrapperArgs(["--zenith-account=x"]).accountSelector, "x");
});

test("list accounts writes rows and never spawns agy", async () => {
  const { deps, writes } = fixture();
  assert.equal(await runAgyWrapper(["--list-accounts"], deps), 0);
  assert.match(writes.out, new RegExp(`\\* ${a.id}\\tPersonal\\tme@example.com\\tenabled\\tready`));
  assert.equal(writes.spawned, 0);
});

test("fails closed for missing account, disabled, unlogged-in, and suspended", async () => {
  for (const [overrides, args, message] of [
    [{ getAccounts: () => [] }, ["--account", "bad"], /No Antigravity account matches/],
    [{ getAccounts: () => [{ ...a, enabled: false }] }, ["--account", a.id], /disabled/],
    [{ accountHasLoginFile: () => false }, [], /no login file/],
    [{ getStatus: () => "suspended" }, [], /suspended/],
  ]) {
    const { deps, writes } = fixture(overrides);
    assert.equal(await runAgyWrapper(args, deps), 1);
    assert.match(writes.err, message);
    assert.equal(writes.spawned, 0);
  }
});

test("builds isolated auth environment and preserves host tools and caller overrides", () => {
  const env = buildAgyWrapperEnv(a, {
    env: { HOME: "/real", PATH: "/bin", SSH_AUTH_SOCK: "/sock", GRADLE_USER_HOME: "/custom" },
    paths: () => ({ isolatedHome: "/account/home" }),
    exists: (file) => file.endsWith(".gitconfig"),
  });
  assert.equal(env.HOME, "/account/home");
  assert.equal(env.GEMINI_HOME, "/account/home/.gemini");
  assert.equal(env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, "1");
  assert.equal(env.AGY_ACP_FORCE_FILE_TOKEN_STORAGE, "1");
  assert.equal(env.GIT_CONFIG_GLOBAL, "/real/.gitconfig");
  assert.equal(env.GRADLE_USER_HOME, "/custom");
  assert.equal(env.GH_CONFIG_DIR, "/real/.config/gh");
  assert.equal(env.SSH_AUTH_SOCK, "/sock");
  assert.equal(env.PATH, "/bin");
});

test("passes native arguments and spawn options, returning child exit code", async () => {
  const { deps, writes } = fixture();
  const result = await runAgyWrapper(["-p", "hello", "--model", "gemini", "--output-format", "json"], deps);
  assert.equal(result, 7);
  assert.deepEqual(writes.args, ["-p", "hello", "--model", "gemini", "--output-format", "json"]);
  assert.equal(writes.opts.stdio, "inherit");
  assert.equal(writes.opts.cwd, process.cwd());
  assert.deepEqual(writes.opts.env, { HOME: "/isolated" });
});

test("native runner translates signal exits to conventional codes", async () => {
  const { deps, writes } = fixture({ runChild: undefined });
  deps.spawn = () => {
    writes.spawned += 1;
    const child = new EventEmitter();
    child.kill = () => {};
    queueMicrotask(() => child.emit("exit", null, "SIGTERM"));
    return child;
  };
  assert.equal(await runAgyWrapper([], deps), 143);
});
