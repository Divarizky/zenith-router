import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initDb } from "../src/db/index.js";
import { recordUsage, getUsageStats } from "../src/services/usage.js";
import {
  findRtkBinary,
  getRtkDbPath,
  detectInstalledHarnesses,
  previewRtkInit,
  syncRtkHarnesses,
  patchPiRtkExtension,
  ensureRtkCliInstalled,
  getRtkCliStats,
  getRtkLiveLogs,
  resetInstallStateForTest,
} from "../src/services/rtkCli.js";
import { app } from "../src/index.js";

test("findRtkBinary & getRtkDbPath resolve cross-platform paths for win32, darwin, linux", () => {
  const winBin = findRtkBinary({
    platform: "win32",
    home: "C:\\Users\\dev",
    env: { PATH: "", LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
    existsSync: (p) => p.includes("rtk.exe") && p.includes("AppData"),
  });
  assert.ok(winBin && winBin.endsWith("rtk.exe"));

  const macBin = findRtkBinary({
    platform: "darwin",
    home: "/Users/dev",
    env: { PATH: "" },
    existsSync: (p) => p === "/opt/homebrew/bin/rtk",
  });
  assert.strictEqual(macBin, "/opt/homebrew/bin/rtk");

  const linuxDb = getRtkDbPath({
    platform: "linux",
    home: "/home/dev",
    env: {},
    existsSync: () => false,
  });
  assert.strictEqual(linuxDb, join("/home/dev", ".local", "share", "rtk", "history.db"));

  const macDb = getRtkDbPath({
    platform: "darwin",
    home: "/Users/dev",
    env: {},
    existsSync: (p) => p.includes("Application Support"),
  });
  assert.strictEqual(macDb, join("/Users/dev", "Library", "Application Support", "rtk", "history.db"));

  const winDb = getRtkDbPath({
    platform: "win32",
    home: "C:\\Users\\dev",
    env: { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
    existsSync: (p) => p.includes("AppData"),
  });
  assert.ok(winDb.includes("rtk") && winDb.endsWith("history.db"));
});

test("detectInstalledHarnesses marks newly detected harnesses when not yet synced", () => {
  const harnesses = detectInstalledHarnesses({
    platform: "linux",
    home: "/home/dev",
    env: { PATH: "" },
    syncedIds: ["claude"],
    existsSync: (p) => p === join("/home/dev", ".claude") || p === join("/home/dev", ".codex"),
  });

  const claude = harnesses.find((h) => h.id === "claude");
  const codex = harnesses.find((h) => h.id === "codex");
  const cursor = harnesses.find((h) => h.id === "cursor");

  assert.strictEqual(claude.detected, true);
  assert.strictEqual(claude.synced, true);
  assert.strictEqual(claude.isNew, false);

  assert.strictEqual(codex.detected, true);
  assert.strictEqual(codex.synced, false);
  assert.strictEqual(codex.isNew, true);

  assert.strictEqual(cursor.detected, false);
  assert.strictEqual(cursor.isNew, false);
});

test("previewRtkInit & syncRtkHarnesses run dry-run and init commands for selected harnesses", async () => {
  const calls = [];
  const execFile = async (bin, args) => {
    calls.push({ bin, args });
    return { stdout: `ok ${args.join(" ")}`, stderr: "" };
  };
  const baseOpts = {
    platform: "linux",
    home: "/home/dev",
    env: { PATH: "/usr/local/bin" },
    existsSync: (p) => p === "/usr/local/bin/rtk" || p === join("/home/dev", ".claude") || p === join("/home/dev", ".gemini", "settings.json"),
    allowInTest: true,
    execFile,
  };

  const preview = await previewRtkInit({ ...baseOpts, agents: ["claude", "gemini"] });
  assert.strictEqual(preview.installed, true);
  assert.strictEqual(preview.previews.length, 2);
  assert.ok(preview.previews[0].dryRun);
  assert.ok(calls[0].args.includes("--dry-run"));

  const syncRes = await syncRtkHarnesses({ ...baseOpts, agents: ["claude"] });
  assert.strictEqual(syncRes.ok, true);
  assert.deepStrictEqual(syncRes.synced, ["claude"]);
  assert.deepStrictEqual(calls.at(-1).args, ["init", "-g", "--agent", "claude", "--auto-patch"]);
});

test("patchPiRtkExtension rewrites rtk binary to absolute path and syncs PI_CODING_AGENT_DIR", () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "pi-rtk-patch-"));
  const defaultAgentDir = join(tmpDir, ".pi", "agent");
  const defaultDir = join(defaultAgentDir, "extensions");
  const defaultFile = join(defaultDir, "rtk.ts");
  const settingsFile = join(defaultAgentDir, "settings.json");
  const customAgentDir = join(tmpDir, "custom-pi");
  try {
    mkdirSync(defaultDir, { recursive: true });
    writeFileSync(defaultFile, 'await pi.exec("rtk", ["--version"]);\nawait pi.exec("rtk", ["rewrite", "--", cmd]);', "utf8");
    writeFileSync(settingsFile, JSON.stringify({ extensions: ["+builtin:mcp"] }, null, 2), "utf8");

    const ok = patchPiRtkExtension({
      binaryPath: "/home/linuxbrew/.linuxbrew/bin/rtk",
      home: tmpDir,
      env: { PI_CODING_AGENT_DIR: customAgentDir },
    });
    assert.strictEqual(ok, true);

    const updated = readFileSync(defaultFile, "utf8");
    assert.ok(updated.includes('pi.exec("/home/linuxbrew/.linuxbrew/bin/rtk",'));
    assert.ok(!updated.includes('pi.exec("rtk",'));

    const settingsUpdated = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.deepStrictEqual(settingsUpdated.extensions, ["+builtin:mcp", defaultFile]);

    // Idempotent: second run must not duplicate rtk.ts in settings.json.
    patchPiRtkExtension({ binaryPath: "/home/linuxbrew/.linuxbrew/bin/rtk", home: tmpDir, env: {} });
    const settingsAfterSecond = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.deepStrictEqual(settingsAfterSecond.extensions, ["+builtin:mcp", defaultFile]);

    const customFile = join(customAgentDir, "extensions", "rtk.ts");
    assert.strictEqual(readFileSync(customFile, "utf8"), updated);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ensureRtkCliInstalled supports brew on Unix and prebuilt fallback on Windows", async () => {
  resetInstallStateForTest();
  const commands = [];
  let installed = false;
  const unixState = await ensureRtkCliInstalled({
    platform: "linux",
    home: "/home/dev",
    env: { PATH: "/home/linuxbrew/.linuxbrew/bin" },
    allowInTest: true,
    existsSync: (p) => {
      if (p === "/home/linuxbrew/.linuxbrew/bin/brew") return true;
      if (installed && p === "/home/linuxbrew/.linuxbrew/bin/rtk") return true;
      return false;
    },
    runCommand: async (cmd, args) => {
      commands.push([cmd, ...args]);
      installed = true;
      return { stdout: "ok", stderr: "" };
    },
  });
  assert.strictEqual(unixState.status, "installed");
  assert.strictEqual(unixState.method, "brew");
  assert.deepStrictEqual(commands[0], ["/home/linuxbrew/.linuxbrew/bin/brew", "install", "rtk-ai/tap/rtk"]);

  resetInstallStateForTest();
  let winInstalled = false;
  const winState = await ensureRtkCliInstalled({
    platform: "win32",
    home: "C:\\Users\\dev",
    env: { PATH: "", LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
    allowInTest: true,
    existsSync: (p) => winInstalled && p.includes("rtk.exe"),
    installWindowsPrebuilt: async () => {
      winInstalled = true;
      return "C:\\Users\\dev\\AppData\\Local\\rtk\\bin\\rtk.exe";
    },
  });
  assert.strictEqual(winState.status, "installed");
  assert.strictEqual(winState.method, "github-release");
});

test("getRtkCliStats parses RTK 1.4 summaries, including an empty history", async () => {
  for (const [summary, expected] of [
    [
      { total_commands: 30, total_input: 9864, total_output: 3166, total_saved: 6698, avg_savings_pct: 67.903 },
      [30, 9864, 3166, 6698, 67.9],
    ],
    [
      { total_commands: 0, total_input: 0, total_output: 0, total_saved: 0, avg_savings_pct: 0 },
      [0, 0, 0, 0, 0],
    ],
  ]) {
    const stats = await getRtkCliStats({
      platform: "linux",
      acpRoot: join(tmpdir(), "nonexistent-acp-dir"),
      env: { PATH: "/usr/local/bin" },
      existsSync: (p) => p === "/usr/local/bin/rtk",
      allowInTest: true,
      bypassCache: true,
      execFile: async () => ({ stdout: JSON.stringify({ summary }) }),
    });
    assert.strictEqual(stats.source, "rtk-gain-json");
    assert.deepStrictEqual(
      [stats.totalCommands, stats.inputTokens, stats.outputTokens, stats.savedTokens, stats.savingsPct],
      expected,
    );
  }
});

test("getRtkCliStats parses legacy rtk gain JSON and falls back to SQLite history.db", async () => {
  resetInstallStateForTest();
  const fromJson = await getRtkCliStats({
    platform: "linux",
    acpRoot: join(tmpdir(), "nonexistent-acp-dir"),
    env: { PATH: "/usr/local/bin" },
    existsSync: (p) => p === "/usr/local/bin/rtk",
    allowInTest: true,
    bypassCache: true,
    execFile: async () => ({
      stdout: JSON.stringify({
        summary: { total_commands: 12, input_tokens: 10000, output_tokens: 3000, saved_tokens: 7000, savings_pct: 70 },
        top_commands: [{ command: "git diff", count: 5, saved_tokens: 4000 }],
      }),
    }),
  });
  assert.strictEqual(fromJson.available, true);
  assert.strictEqual(fromJson.savedTokens, 7000);
  assert.strictEqual(fromJson.savingsPct, 70);
  assert.strictEqual(fromJson.topCommands[0].command, "git diff");

  const tmpDir = mkdtempSync(join(tmpdir(), "rtk-db-"));
  const dbPath = join(tmpDir, "history.db");
  const acpDir = join(tmpDir, "acp", "profile-1", "home", ".local", "share", "rtk");
  const acpDbPath = join(acpDir, "history.db");
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE commands (id INTEGER PRIMARY KEY, command TEXT, input_tokens INTEGER, output_tokens INTEGER, saved_tokens INTEGER);
      INSERT INTO commands (command, input_tokens, output_tokens, saved_tokens) VALUES ('cargo test', 5000, 1000, 4000);
    `);
    db.close();

    const { mkdirSync } = await import("node:fs");
    mkdirSync(acpDir, { recursive: true });
    const acpDb = new DatabaseSync(acpDbPath);
    acpDb.exec(`
      CREATE TABLE commands (id INTEGER PRIMARY KEY, command TEXT, input_tokens INTEGER, output_tokens INTEGER, saved_tokens INTEGER);
      INSERT INTO commands (command, input_tokens, output_tokens, saved_tokens) VALUES ('git status', 1000, 400, 600);
    `);
    acpDb.close();

    for (const invalidGain of [
      undefined, // No RTK binary.
      { summary: { total_commands: 12 } },
      { summary: { total_commands: 12, total_input: "", total_output: 0 } },
      { summary: { total_commands: 12, total_input: 10000, total_output: 3000, total_saved: -1 } },
    ]) {
      const fromDb = await getRtkCliStats({
        platform: "linux",
        home: tmpDir,
        acpRoot: join(tmpDir, "acp"),
        env: { PATH: invalidGain ? "/usr/local/bin" : "", RTK_DB_PATH: dbPath },
        existsSync: (p) => p === dbPath || p === acpDbPath || p === join(tmpDir, "acp") ||
          (Boolean(invalidGain) && p === "/usr/local/bin/rtk"),
        allowInTest: true,
        bypassCache: true,
        execFile: async () => ({ stdout: JSON.stringify(invalidGain) }),
      });
      assert.strictEqual(fromDb.available, true);
      assert.strictEqual(fromDb.source, "rtk-history-db+rtk-history-db");
      assert.strictEqual(fromDb.totalCommands, 2);
      assert.strictEqual(fromDb.savedTokens, 4600);
      assert.strictEqual(fromDb.topCommands[0].command, "cargo test");
      assert.strictEqual(fromDb.topCommands[1].command, "git status");
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("usage_history persists gateway saved_tokens & saved_chars and /api/rtk/* endpoints respond", async () => {
  initDb(":memory:");
  recordUsage({
    provider: "openai",
    model: "gpt-4o",
    inputTokens: 100,
    outputTokens: 50,
    savedTokens: 42,
    savedChars: 168,
  });

  const stats = getUsageStats({ days: 30 });
  assert.strictEqual(stats.summary.total_saved_tokens, 42);
  assert.strictEqual(stats.summary.total_saved_chars, 168);

  const statusRes = await app.request("/api/rtk/status");
  assert.strictEqual(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.ok(Array.isArray(statusJson.harnesses));

  const statsRes = await app.request("/api/rtk/stats");
  assert.strictEqual(statsRes.status, 200);
  const statsJson = await statsRes.json();
  assert.strictEqual(statsJson.gateway.savedTokens, 42);
  assert.strictEqual(statsJson.gateway.savedChars, 168);

  const logsRes = await app.request("/api/rtk/logs?source=gateway&limit=10");
  assert.strictEqual(logsRes.status, 200);
  const logsJson = await logsRes.json();
  assert.ok(Array.isArray(logsJson.events));
  assert.strictEqual(logsJson.events[0].source, "gateway");
  assert.strictEqual(logsJson.events[0].savedTokens, 42);
});

test("getRtkLiveLogs combines CLI history JSON, ACP SQLite, and gateway logs sorted newest first", async () => {
  resetInstallStateForTest();
  const tmpDir = mkdtempSync(join(tmpdir(), "rtk-live-"));
  const acpDir = join(tmpDir, "acp", "prof-1", "home", ".local", "share", "rtk");
  const acpDbPath = join(acpDir, "history.db");
  try {
    mkdirSync(acpDir, { recursive: true });
    const acpDb = new DatabaseSync(acpDbPath);
    acpDb.exec(`
      CREATE TABLE commands (id INTEGER PRIMARY KEY, timestamp TEXT, rtk_cmd TEXT, input_tokens INTEGER, output_tokens INTEGER, saved_tokens INTEGER);
      INSERT INTO commands (timestamp, rtk_cmd, input_tokens, output_tokens, saved_tokens) VALUES ('2026-12-18T05:00:10.000Z', 'rtk git diff', 200, 50, 150);
    `);
    acpDb.close();

    const result = await getRtkLiveLogs({
      platform: "linux",
      home: tmpDir,
      acpRoot: join(tmpDir, "acp"),
      env: { PATH: "/usr/local/bin" },
      existsSync: (p) => p === "/usr/local/bin/rtk" || p === acpDbPath || p === join(tmpDir, "acp"),
      allowInTest: true,
      bypassCache: true,
      execFile: async () => ({
        stdout: JSON.stringify({
          commands: [
            { id: 1, timestamp: "2026-12-18T05:00:30.000Z", rtk_cmd: "rtk git status", input_tokens: 100, output_tokens: 40, saved_tokens: 60 },
          ],
        }),
      }),
      getGatewayLogs: () => [
        { id: 9, provider: "openai", model: "gpt-4o", input_tokens: 500, saved_tokens: 100, timestamp: Date.parse("2026-12-18T05:00:20.000Z") },
      ],
    });

    assert.strictEqual(result.events.length, 3);
    assert.strictEqual(result.events[0].command, "rtk git status");
    assert.strictEqual(result.events[0].source, "cli");
    assert.strictEqual(result.events[1].command, "openai/gpt-4o");
    assert.strictEqual(result.events[1].source, "gateway");
    assert.strictEqual(result.events[2].command, "rtk git diff");
    assert.ok(result.events[2].origin.startsWith("acp:"));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
