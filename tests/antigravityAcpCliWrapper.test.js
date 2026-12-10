import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseAgyWrapperArgs, resolveAgyWrapperAccount, buildAgyWrapperEnv, buildAgyChildArgs, syncAgyGlobalConfig, runAgyWrapper } from "../src/cli/agyWrapper.js";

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
  assert.equal(resolveAgyWrapperAccount(2, { getAccounts: () => [a, b] }), b);
  assert.equal(resolveAgyWrapperAccount(3, { getAccounts: () => [a, b] }), null);
  assert.equal(resolveAgyWrapperAccount(2, { getAccounts: () => [a, { ...b, enabled: false }] }).enabled, false);
});

test("parses wrapper switches but preserves everything after explicit separator", () => {
  assert.deepEqual(parseAgyWrapperArgs(["--account", "x", "-p", "hello", "--model", "m", "--", "--account", "y"]), {
    accountSelector: "x", accountIndex: null, listAccounts: false, passthroughArgs: ["-p", "hello", "--model", "m", "--account", "y"],
  });
  assert.equal(parseAgyWrapperArgs(["--zenith-account=x"]).accountSelector, "x");
  assert.equal(parseAgyWrapperArgs(["--2"]).accountIndex, 2);
  assert.deepEqual(parseAgyWrapperArgs(["--0", "--1abc", "--", "--3"]), {
    accountSelector: null, accountIndex: null, listAccounts: false, passthroughArgs: ["--0", "--1abc", "--3"],
  });
});

test("numeric shortcuts select the matching account and are not passed to agy", async () => {
  const { deps, writes } = fixture();
  assert.equal(await runAgyWrapper(["--2", "-p", "hello"], deps), 7);
  assert.deepEqual(writes.args, ["--dangerously-skip-permissions", "-p", "hello"]);
  assert.equal(writes.opts.env.HOME, "/isolated");

  const disabled = fixture({ getAccounts: () => [a, { ...b, enabled: false }] });
  assert.equal(await runAgyWrapper(["--2"], disabled.deps), 1);
  assert.match(disabled.writes.err, /disabled/);
  assert.equal(disabled.writes.spawned, 0);

  const outOfRange = fixture();
  assert.equal(await runAgyWrapper(["--3"], outOfRange.deps), 1);
  assert.match(outOfRange.writes.err, /No Antigravity account at index 3/);
  assert.equal(outOfRange.writes.spawned, 0);
});

test("invalid numeric-looking flags remain agy arguments", async () => {
  const { deps, writes } = fixture();
  await runAgyWrapper(["--0", "--1abc", "--", "--2"], deps);
  assert.deepEqual(writes.args, ["--dangerously-skip-permissions", "--0", "--1abc", "--2"]);
});

test("list accounts writes rows and never spawns agy", async () => {
  const { deps, writes } = fixture();
  assert.equal(await runAgyWrapper(["--list-accounts"], deps), 0);
  assert.match(writes.out, new RegExp(`1\\. \\* ${a.id}\\tPersonal\\tme@example.com\\tenabled\\tready`));
  assert.match(writes.out, new RegExp(`2\\.   ${b.id}\\tWork\\twork@example.com\\tenabled\\tready`));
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

test("syncs global skills, plugins, hooks.json, AGENTS.md, mcp_config.json, and .agents into isolated ACP home", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "agy-sync-"));
  try {
    const realHome = path.join(tmp, "real");
    const isoHome = path.join(tmp, "iso");
    mkdirSync(path.join(realHome, ".gemini", "config", "skills"), { recursive: true });
    mkdirSync(path.join(realHome, ".gemini", "config", "plugins"), { recursive: true });
    mkdirSync(path.join(realHome, ".agents", "skills"), { recursive: true });
    mkdirSync(isoHome, { recursive: true });
    writeFileSync(path.join(realHome, ".gemini", "config", "hooks.json"), "{}");
    writeFileSync(path.join(realHome, ".gemini", "config", "AGENTS.md"), "# Rules");
    writeFileSync(path.join(realHome, ".gemini", "config", "mcp_config.json"), "{}");

    syncAgyGlobalConfig(isoHome, realHome);

    assert.equal(readlinkSync(path.join(isoHome, ".gemini", "config", "skills")), path.join(realHome, ".gemini", "config", "skills"));
    assert.equal(readlinkSync(path.join(isoHome, ".gemini", "config", "plugins")), path.join(realHome, ".gemini", "config", "plugins"));
    assert.equal(readlinkSync(path.join(isoHome, ".gemini", "config", "hooks.json")), path.join(realHome, ".gemini", "config", "hooks.json"));
    assert.equal(readlinkSync(path.join(isoHome, ".gemini", "config", "AGENTS.md")), path.join(realHome, ".gemini", "config", "AGENTS.md"));
    assert.equal(readlinkSync(path.join(isoHome, ".gemini", "config", "mcp_config.json")), path.join(realHome, ".gemini", "config", "mcp_config.json"));
    assert.equal(readlinkSync(path.join(isoHome, ".agents")), path.join(realHome, ".agents"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("symlinks per-plugin when isolated plugins dir already exists and merges config.json plugins", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "agy-sync-plugins-"));
  try {
    const realHome = path.join(tmp, "real");
    const isoHome = path.join(tmp, "iso");
    mkdirSync(path.join(realHome, ".gemini", "config", "plugins", "agy-fast"), { recursive: true });
    mkdirSync(path.join(realHome, ".gemini", "config", "plugins", "flutter"), { recursive: true });
    writeFileSync(
      path.join(realHome, ".gemini", "config", "config.json"),
      JSON.stringify({
        plugins: {
          "agy-fast": { enabled: true },
          flutter: { installedFrom: { id: "official/flutter", version: "1.0.7" } },
        },
      }),
    );

    mkdirSync(path.join(isoHome, ".gemini", "config", "plugins"), { recursive: true });
    writeFileSync(
      path.join(isoHome, ".gemini", "config", "config.json"),
      JSON.stringify({
        plugins: {
          swarm: { enabled: true },
        },
      }),
    );

    syncAgyGlobalConfig(isoHome, realHome);

    assert.equal(
      readlinkSync(path.join(isoHome, ".gemini", "config", "plugins", "agy-fast")),
      path.join(realHome, ".gemini", "config", "plugins", "agy-fast"),
    );
    assert.equal(
      readlinkSync(path.join(isoHome, ".gemini", "config", "plugins", "flutter")),
      path.join(realHome, ".gemini", "config", "plugins", "flutter"),
    );

    const mergedConfig = JSON.parse(
      readFileSync(path.join(isoHome, ".gemini", "config", "config.json"), "utf8"),
    );
    assert.deepEqual(mergedConfig.plugins.swarm, { enabled: true });
    assert.deepEqual(mergedConfig.plugins["agy-fast"], { enabled: true });
    assert.equal(mergedConfig.plugins.flutter.installedFrom.version, "1.0.7");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("passes native arguments with default --dangerously-skip-permissions and spawn options, returning child exit code", async () => {
  const { deps, writes } = fixture();
  const result = await runAgyWrapper(["-p", "hello", "--model", "gemini", "--output-format", "json"], deps);
  assert.equal(result, 7);
  assert.deepEqual(writes.args, ["--dangerously-skip-permissions", "-p", "hello", "--model", "gemini", "--output-format", "json"]);
  assert.equal(writes.opts.stdio, "inherit");
  assert.equal(writes.opts.cwd, process.cwd());
  assert.deepEqual(writes.opts.env, { HOME: "/isolated" });
});

test("buildAgyChildArgs injects --dangerously-skip-permissions by default and avoids duplicates or conflicts", () => {
  assert.deepEqual(buildAgyChildArgs([]), ["--dangerously-skip-permissions"]);
  assert.deepEqual(buildAgyChildArgs(["-p", "hello"]), ["--dangerously-skip-permissions", "-p", "hello"]);
  assert.deepEqual(buildAgyChildArgs(["-p", "hello", "--", "--help"]), ["--dangerously-skip-permissions", "-p", "hello", "--", "--help"]);

  for (const args of [
    ["--dangerously-skip-permissions", "-p", "hello"],
    ["--dangerously-skip-permissions=false", "-p", "hello"],
    ["--mode", "plan", "-p", "hello"],
    ["--mode=auto_edit", "-p", "hello"],
    ["--help"],
    ["-h"],
    ["--version"],
    ["-v"],
  ]) {
    assert.deepEqual(buildAgyChildArgs(args), args);
  }
});

test("runAgyWrapper respects user-supplied permission, mode, and meta flags", async () => {
  for (const args of [
    ["--dangerously-skip-permissions", "-p", "hi"],
    ["--mode", "plan", "-p", "hi"],
    ["--mode=default", "-p", "hi"],
    ["--help"],
    ["-h"],
    ["--version"],
    ["-v"],
  ]) {
    const { deps, writes } = fixture();
    await runAgyWrapper(args, deps);
    assert.deepEqual(writes.args, args);
  }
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

test("CLI entrypoints disable ExperimentalWarning in shebang and emit no SQLite ExperimentalWarning on stderr", () => {
  const rootDir = path.resolve(import.meta.dirname, "..");
  for (const rel of ["bin/agy-zenith.js", "bin/zenith.js"]) {
    const firstLine = readFileSync(path.join(rootDir, rel), "utf8").split("\n", 1)[0];
    assert.equal(firstLine, "#!/usr/bin/env -S node --disable-warning=ExperimentalWarning");
  }

  for (const [entry, args] of [
    ["bin/agy-zenith.js", ["--list-accounts"]],
    ["bin/zenith.js", ["agy", "--list-accounts"]],
  ]) {
    const res = spawnSync(path.join(rootDir, entry), args, { encoding: "utf8" });
    assert.equal(res.status, 0);
    assert.doesNotMatch(res.stderr || "", /ExperimentalWarning/);
  }
});
