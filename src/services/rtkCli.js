import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";

const execFileAsync = promisify(execFile);

function isTestRun() {
  return process.env.NODE_ENV === "test" || Boolean(process.env.NODE_TEST_CONTEXT);
}

/**
 * Cross-platform catalog of AI coding harnesses supported by `rtk init`.
 * Each entry defines config directories and CLI binary names used to detect
 * whether the harness is present on Windows, macOS, or Linux.
 */
export const HARNESS_CATALOG = [
  {
    id: "claude",
    name: "Claude Code",
    integration: "Hook",
    initFlags: ["-g", "--agent", "claude"],
    binaries: ["claude"],
    configPaths: ({ home, appData, localAppData }) => [
      join(home, ".claude"),
      join(appData, "Claude"),
      join(localAppData, "Claude"),
    ],
  },
  {
    id: "codex",
    name: "Codex CLI",
    integration: "Hook",
    initFlags: ["-g", "--codex"],
    binaries: ["codex"],
    configPaths: ({ home }) => [join(home, ".codex")],
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    integration: "Hook",
    initFlags: ["-g", "--gemini"],
    binaries: ["gemini"],
    configPaths: ({ home }) => [join(home, ".gemini", "settings.json"), join(home, ".gemini", "GEMINI.md")],
  },
  {
    id: "antigravity",
    name: "Google Antigravity",
    integration: "Rules",
    initFlags: ["-g", "--agent", "antigravity"],
    binaries: ["agy", "antigravity"],
    configPaths: ({ home, appData }) => [
      join(home, ".gemini", "antigravity"),
      join(home, ".gemini", "antigravity-cli"),
      join(appData, "Antigravity"),
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    integration: "Hook",
    initFlags: ["-g", "--agent", "cursor"],
    binaries: ["cursor"],
    configPaths: ({ home, appData }) => [
      join(home, ".cursor"),
      join(appData, "Cursor"),
      join(home, "Library", "Application Support", "Cursor"),
    ],
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    integration: "Hook",
    initFlags: ["-g", "--copilot"],
    binaries: ["github-copilot-cli", "copilot"],
    configPaths: ({ home, localAppData }) => [
      join(home, ".copilot"),
      join(home, ".config", "github-copilot"),
      join(localAppData, "github-copilot"),
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    integration: "Plugin",
    initFlags: ["-g", "--opencode"],
    binaries: ["opencode"],
    configPaths: ({ home, appData }) => [
      join(home, ".config", "opencode"),
      join(home, ".opencode"),
      join(appData, "opencode"),
    ],
  },
  {
    id: "pi",
    name: "Pi / Oh My Pi",
    integration: "Plugin",
    initFlags: ["-g", "--agent", "pi"],
    binaries: ["pi", "omp"],
    configPaths: ({ home }) => [join(home, ".pi"), join(home, ".omp")],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    integration: "Rules",
    initFlags: ["-g", "--agent", "windsurf"],
    binaries: ["windsurf"],
    configPaths: ({ home, appData }) => [
      join(home, ".codeium", "windsurf"),
      join(appData, "Windsurf"),
      join(home, "Library", "Application Support", "Windsurf"),
    ],
  },
  {
    id: "cline",
    name: "Cline / Roo Code",
    integration: "Rules",
    initFlags: ["-g", "--agent", "cline"],
    binaries: ["cline"],
    configPaths: ({ home }) => [join(home, ".cline"), join(home, ".roo-code")],
  },
  {
    id: "kilocode",
    name: "Kilo Code",
    integration: "Rules",
    initFlags: ["-g", "--agent", "kilocode"],
    binaries: ["kilocode"],
    configPaths: ({ home }) => [join(home, ".kilocode")],
  },
  {
    id: "trae",
    name: "Trae",
    integration: "Hook",
    initFlags: ["-g", "--agent", "trae"],
    binaries: ["trae"],
    configPaths: ({ home, appData }) => [
      join(home, ".trae"),
      join(appData, "Trae"),
      join(home, "Library", "Application Support", "Trae"),
    ],
  },
  {
    id: "hermes",
    name: "Hermes",
    integration: "Plugin",
    initFlags: ["-g", "--agent", "hermes"],
    binaries: ["hermes"],
    configPaths: ({ home }) => [join(home, ".hermes")],
  },
  {
    id: "kimi",
    name: "Kimi AI",
    integration: "Rules",
    initFlags: ["-g", "--agent", "kimi"],
    binaries: ["kimi"],
    configPaths: ({ home }) => [join(home, ".kimi")],
  },
  {
    id: "vibe",
    name: "Mistral Vibe",
    integration: "Hook",
    initFlags: ["-g", "--agent", "vibe"],
    binaries: ["vibe"],
    configPaths: ({ home }) => [join(home, ".vibe")],
  },
  {
    id: "droid",
    name: "Factory Droid",
    integration: "Hook",
    initFlags: ["-g", "--agent", "droid"],
    binaries: ["droid"],
    configPaths: ({ home }) => [join(home, ".factory")],
  },
];

let installPromise = null;
let installState = {
  status: "idle", // idle | installing | installed | error
  method: null,
  message: "",
  error: null,
  startedAt: null,
  finishedAt: null,
};

let statsCache = {
  fetchedAt: 0,
  data: null,
};

function getEnvPaths(env = process.env, home = homedir()) {
  return {
    home,
    appData: env.APPDATA || join(home, "AppData", "Roaming"),
    localAppData: env.LOCALAPPDATA || join(home, "AppData", "Local"),
    xdgDataHome: env.XDG_DATA_HOME || join(home, ".local", "share"),
  };
}

/**
 * Search PATH and well-known per-OS install directories for a binary.
 */
export function findBinary(names, options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const home = options.home || homedir();
  const exists = options.existsSync || existsSync;
  const pathDirs = (env.PATH || "").split(delimiter).filter(Boolean);
  const { appData, localAppData } = getEnvPaths(env, home);

  const extraDirs =
    platform === "win32"
      ? [
          join(localAppData, "rtk", "bin"),
          join(localAppData, "Programs", "rtk"),
          join(appData, "npm"),
          join(home, ".cargo", "bin"),
          join(home, "scoop", "shims"),
          join(home, ".local", "bin"),
        ]
      : [
          "/opt/homebrew/bin",
          "/usr/local/bin",
          "/home/linuxbrew/.linuxbrew/bin",
          join(home, ".cargo", "bin"),
          join(home, ".local", "bin"),
          join(home, ".bun", "bin"),
        ];

  const allDirs = [...new Set([...pathDirs, ...extraDirs])];
  const candidateList = Array.isArray(names) ? names : [names];

  for (const dir of allDirs) {
    for (const name of candidateList) {
      const variants =
        platform === "win32" && !name.toLowerCase().endsWith(".exe")
          ? [`${name}.exe`, `${name}.cmd`, name]
          : [name];
      for (const variant of variants) {
        const fullPath = join(dir, variant);
        if (exists(fullPath)) return fullPath;
      }
    }
  }
  return null;
}

export function findRtkBinary(options = {}) {
  return findBinary("rtk", options);
}

/**
 * Resolve the cross-platform path to rtk-ai/rtk's history.db.
 */
export function getRtkDbPath(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const home = options.home || homedir();
  const exists = options.existsSync || existsSync;

  if (env.RTK_DB_PATH) return env.RTK_DB_PATH;

  const { appData, localAppData, xdgDataHome } = getEnvPaths(env, home);
  const candidates =
    platform === "darwin"
      ? [
          join(home, "Library", "Application Support", "rtk", "history.db"),
          join(xdgDataHome, "rtk", "history.db"),
        ]
      : platform === "win32"
        ? [
            join(localAppData, "rtk", "history.db"),
            join(appData, "rtk", "history.db"),
            join(home, ".local", "share", "rtk", "history.db"),
          ]
        : [join(xdgDataHome, "rtk", "history.db")];

  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return candidates[0];
}

/**
 * Discover isolated rtk history.db files inside agy-zenith ACP worker homes
 * (~/.config/zenith-router/acp/<id>/home/...).
 */
export function getAcpRtkDbPaths(options = {}) {
  const home = options.home || homedir();
  const exists = options.existsSync || existsSync;
  const readDir = options.readdirSync || readdirSync;
  const acpRoot = options.acpRoot || join(home, ".config", "zenith-router", "acp");
  if (!exists(acpRoot)) return [];

  const found = [];
  try {
    const entries = readDir(acpRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry?.isDirectory?.()) continue;
      const acpHome = join(acpRoot, entry.name, "home");
      const candidate = getRtkDbPath({
        ...options,
        home: acpHome,
        env: {},
      });
      if (exists(candidate)) {
        found.push(candidate);
      }
    }
  } catch {}
  return found;
}

/**
 * Detect which supported AI coding harnesses are installed on this device.
 */
export function detectInstalledHarnesses(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const home = options.home || homedir();
  const exists = options.existsSync || existsSync;
  const syncedIds = new Set(Array.isArray(options.syncedIds) ? options.syncedIds : []);
  const envPaths = getEnvPaths(env, home);

  return HARNESS_CATALOG.map((harness) => {
    const matchedBinary = findBinary(harness.binaries, { platform, env, home, existsSync: exists });
    const paths = harness.configPaths(envPaths);
    const matchedPath = paths.find((p) => exists(p)) || null;
    const detected = Boolean(matchedBinary || matchedPath);
    const reason = matchedBinary
      ? `binary: ${matchedBinary}`
      : matchedPath
        ? `config: ${matchedPath}`
        : null;

    return {
      id: harness.id,
      name: harness.name,
      integration: harness.integration,
      initFlags: harness.initFlags,
      initCommand: `rtk init ${harness.initFlags.join(" ")}`,
      detected,
      synced: syncedIds.has(harness.id),
      isNew: detected && !syncedIds.has(harness.id),
      reason,
    };
  });
}

async function runExec(cmd, args, options = {}) {
  const timeout = options.timeoutMs || 15000;
  return execFileAsync(cmd, args, {
    timeout,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    env: { RTK_TELEMETRY_DISABLED: "1", ...(options.env || process.env) },
  });
}

function runShellCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: Boolean(options.shell),
      env: options.env || process.env,
    });

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-4000);
    });
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error(`Command timed out after ${options.timeoutMs || 180000}ms`));
    }, options.timeoutMs || 180000);

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const msg = (stderr || stdout || `Exit code ${code}`).trim();
        reject(new Error(msg));
      }
    });
  });
}

async function installWindowsPrebuilt(options = {}) {
  const env = options.env || process.env;
  const home = options.home || homedir();
  const { localAppData } = getEnvPaths(env, home);
  const installDir = join(localAppData, "rtk", "bin");
  const tmpZip = join(localAppData, "rtk", "rtk-windows.zip");

  mkdirSync(installDir, { recursive: true });
  const releaseRes = await fetch("https://api.github.com/repos/rtk-ai/rtk/releases/latest", {
    headers: { "User-Agent": "zenith-router" },
  });
  if (!releaseRes.ok) {
    throw new Error(`GitHub release lookup failed (${releaseRes.status})`);
  }
  const release = await releaseRes.json();
  const assets = (release.assets || []).filter(
    (a) => /windows|pc-windows-msvc/i.test(a.name) && /\.zip$/i.test(a.name)
  );
  const archPattern = process.arch === "arm64" ? /aarch64|arm64/i : /x86_64|amd64|x64/i;
  const asset = assets.find((a) => archPattern.test(a.name)) || assets[0];
  if (!asset?.browser_download_url) {
    throw new Error("No Windows prebuilt zip found in latest release");
  }

  const binRes = await fetch(asset.browser_download_url, {
    headers: { "User-Agent": "zenith-router" },
  });
  if (!binRes.ok) {
    throw new Error(`Failed to download ${asset.name} (${binRes.status})`);
  }
  const buf = Buffer.from(await binRes.arrayBuffer());
  const { writeFileSync } = await import("node:fs");
  writeFileSync(tmpZip, buf);

  try {
    await runShellCommand("powershell", [
      "-NoProfile",
      "-Command",
      `Expand-Archive -LiteralPath '${tmpZip.replace(/'/g, "''")}' -DestinationPath '${installDir.replace(/'/g, "''")}' -Force`,
    ]);
  } finally {
    try {
      rmSync(tmpZip, { force: true });
    } catch {}
  }

  const installedBin = join(installDir, "rtk.exe");
  if (!existsSync(installedBin)) {
    throw new Error("rtk.exe missing after archive extraction");
  }
  // Best-effort: add installDir to Windows User PATH so agent hooks can invoke `rtk` directly.
  try {
    const escapedDir = installDir.replace(/'/g, "''");
    await runShellCommand("powershell", [
      "-NoProfile",
      "-Command",
      `$p = [Environment]::GetEnvironmentVariable('Path', 'User'); if (-not ($p -split ';' | Where-Object { $_ -eq '${escapedDir}' })) { [Environment]::SetEnvironmentVariable('Path', (($p ? ($p.TrimEnd(';') + ';') : '') + '${escapedDir}'), 'User') }`,
    ]);
  } catch {}
  return installedBin;
}

export function getInstallState() {
  return { ...installState };
}

export function resetInstallStateForTest() {
  installPromise = null;
  statsCache = { fetchedAt: 0, data: null };
  logsCache = { key: "", fetchedAt: 0, data: null };
  installState = {
    status: "idle",
    method: null,
    message: "",
    error: null,
    startedAt: null,
    finishedAt: null,
  };
}

/**
 * Install rtk-ai/rtk asynchronously in the background across Windows, macOS, and Linux.
 */
export function ensureRtkCliInstalled(options = {}) {
  const existing = findRtkBinary(options);
  if (existing) {
    installState = {
      status: "installed",
      method: "existing",
      message: `Found at ${existing}`,
      error: null,
      startedAt: installState.startedAt || Date.now(),
      finishedAt: Date.now(),
    };
    return Promise.resolve(getInstallState());
  }

  if (installPromise) return installPromise;
  if (isTestRun() && !options.allowInTest) {
    installState = {
      status: "idle",
      method: "test-skip",
      message: "Skipped real install during test run",
      error: null,
      startedAt: Date.now(),
      finishedAt: Date.now(),
    };
    return Promise.resolve(getInstallState());
  }

  const platform = options.platform || process.platform;
  const runCmd = options.runCommand || runShellCommand;

  installState = {
    status: "installing",
    method: null,
    message: "Starting rtk-ai/rtk installation...",
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
  };

  installPromise = (async () => {
    try {
      if (platform === "win32") {
        const cargoBin = findBinary("cargo", options);
        try {
          installState.method = "github-release";
          installState.message = "Downloading Windows release from GitHub...";
          await (options.installWindowsPrebuilt || installWindowsPrebuilt)(options);
        } catch (winErr) {
          if (!cargoBin) throw winErr;
          installState.method = "cargo";
          installState.message = "Installing via cargo install --git...";
          await runCmd(cargoBin, ["install", "--git", "https://github.com/rtk-ai/rtk", "--branch", "master", "rtk"], options);
        }
      } else {
        const brewBin = findBinary("brew", options);
        const curlBin = findBinary("curl", options);
        const shBin = findBinary("sh", options);
        const cargoBin = findBinary("cargo", options);

        if (brewBin) {
          installState.method = "brew";
          installState.message = "Installing via Homebrew (rtk-ai/tap/rtk)...";
          await runCmd(brewBin, ["install", "rtk-ai/tap/rtk"], options);
        } else if (curlBin && shBin) {
          installState.method = "install.sh";
          installState.message = "Installing via official install.sh...";
          await runCmd(shBin, ["-c", "curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/master/install.sh | sh"], options);
        } else if (cargoBin) {
          installState.method = "cargo";
          installState.message = "Installing via cargo install --git...";
          await runCmd(cargoBin, ["install", "--git", "https://github.com/rtk-ai/rtk", "--branch", "master", "rtk"], options);
        } else {
          throw new Error("No supported installer found (need brew, curl+sh, or cargo).");
        }
      }

      const installedPath = findRtkBinary(options);
      installState = {
        status: "installed",
        method: installState.method,
        message: installedPath ? `Installed at ${installedPath}` : "Installed rtk-ai/rtk",
        error: null,
        startedAt: installState.startedAt,
        finishedAt: Date.now(),
      };
    } catch (err) {
      installState = {
        status: "error",
        method: installState.method,
        message: "Installation failed",
        error: err.message || String(err),
        startedAt: installState.startedAt,
        finishedAt: Date.now(),
      };
    } finally {
      installPromise = null;
    }
    return getInstallState();
  })();

  return installPromise;
}

/**
 * Inspect current RTK CLI binary status, version, and detected harnesses.
 */
export async function getRtkCliStatus(options = {}) {
  const binaryPath = findRtkBinary(options);
  const dbPath = getRtkDbPath(options);
  const exists = options.existsSync || existsSync;
  let version = null;

  if (binaryPath && (!isTestRun() || options.allowInTest)) {
    try {
      const execFn = options.execFile || runExec;
      const { stdout } = await execFn(binaryPath, ["--version"], { timeoutMs: 3000 });
      version = String(stdout || "").trim() || null;
    } catch {}
  }

  const harnesses = detectInstalledHarnesses(options);
  return {
    platform: options.platform || process.platform,
    installed: Boolean(binaryPath),
    binaryPath,
    version,
    dbPath,
    dbExists: exists(dbPath),
    installState: getInstallState(),
    harnesses,
    newHarnessCount: harnesses.filter((h) => h.isNew).length,
  };
}

/**
 * Preview `rtk init` changes for selected (or all detected) harnesses using `--dry-run`.
 */
export async function previewRtkInit(options = {}) {
  const binaryPath = findRtkBinary(options);
  const detected = detectInstalledHarnesses(options);
  const requestedIds = Array.isArray(options.agents) && options.agents.length > 0
    ? new Set(options.agents)
    : null;

  const targets = detected.filter((h) => (requestedIds ? requestedIds.has(h.id) : h.detected));
  const execFn = options.execFile || runExec;
  const previews = [];

  for (const harness of targets) {
    if (!binaryPath || (isTestRun() && !options.allowInTest)) {
      previews.push({
        id: harness.id,
        name: harness.name,
        integration: harness.integration,
        command: harness.initCommand,
        dryRun: false,
        ok: true,
        output: binaryPath
          ? `Dry-run command: ${harness.initCommand} --dry-run`
          : `RTK binary not installed yet. Will run: ${harness.initCommand}`,
      });
      continue;
    }

    const args = ["init", ...harness.initFlags, "--dry-run"];
    try {
      const { stdout, stderr } = await execFn(binaryPath, args, { timeoutMs: 8000 });
      previews.push({
        id: harness.id,
        name: harness.name,
        integration: harness.integration,
        command: `rtk ${args.join(" ")}`,
        dryRun: true,
        ok: true,
        output: (stdout || stderr || "No changes reported.").trim(),
      });
    } catch (err) {
      previews.push({
        id: harness.id,
        name: harness.name,
        integration: harness.integration,
        command: `rtk ${args.join(" ")}`,
        dryRun: true,
        ok: false,
        output: err.message || String(err),
      });
    }
  }

  return {
    installed: Boolean(binaryPath),
    binaryPath,
    targets: targets.map((t) => t.id),
    previews,
  };
}

/**
 * Ensure Pi's generated rtk.ts extension uses the absolute rtk binary path
 * (so Pi works even when ~/.local/bin or Homebrew is missing from its PATH)
 * and syncs to PI_CODING_AGENT_DIR if configured.
 */
export function patchPiRtkExtension(options = {}) {
  const binaryPath = options.binaryPath;
  if (!binaryPath) return false;
  const home = options.home || homedir();
  const env = options.env || process.env;
  const exists = options.existsSync || existsSync;
  const read = options.readFileSync || readFileSync;
  const write = options.writeFileSync || writeFileSync;
  const mkDir = options.mkdirSync || mkdirSync;

  const defaultExtPath = join(home, ".pi", "agent", "extensions", "rtk.ts");
  if (!exists(defaultExtPath)) return false;

  const raw = read(defaultExtPath, "utf8");
  const patched = raw.replaceAll('pi.exec("rtk",', `pi.exec(${JSON.stringify(binaryPath)},`);
  if (patched !== raw) {
    write(defaultExtPath, patched, "utf8");
  }

  if (env.PI_CODING_AGENT_DIR) {
    const customExtDir = join(env.PI_CODING_AGENT_DIR, "extensions");
    const customExtPath = join(customExtDir, "rtk.ts");
    if (customExtPath !== defaultExtPath) {
      mkDir(customExtDir, { recursive: true });
      write(customExtPath, patched, "utf8");
    }
  }

  // If Pi's settings.json defines an explicit `extensions` list (e.g. ["+builtin:mcp"]),
  // Pi won't load rtk.ts unless its path is listed there as well.
  const agentDirs = [join(home, ".pi", "agent")];
  if (env.PI_CODING_AGENT_DIR && env.PI_CODING_AGENT_DIR !== agentDirs[0]) {
    agentDirs.push(env.PI_CODING_AGENT_DIR);
  }
  for (const agentDir of agentDirs) {
    const settingsPath = join(agentDir, "settings.json");
    const extPath = join(agentDir, "extensions", "rtk.ts");
    if (!exists(settingsPath) || !exists(extPath)) continue;
    try {
      const parsed = JSON.parse(read(settingsPath, "utf8"));
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.extensions)) {
        const alreadyListed = parsed.extensions.some(
          (item) => typeof item === "string" && (item === extPath || item.endsWith("/rtk.ts") || item.endsWith("\\rtk.ts"))
        );
        if (!alreadyListed) {
          parsed.extensions.push(extPath);
          write(settingsPath, JSON.stringify(parsed, null, 2) + "\n", "utf8");
        }
      }
    } catch {}
  }

  return true;
}

/**
 * Execute `rtk init` for selected (or all detected) harnesses.
 */
export async function syncRtkHarnesses(options = {}) {
  const binaryPath = findRtkBinary(options);
  if (!binaryPath) {
    return {
      ok: false,
      error: "RTK CLI binary is not installed yet.",
      synced: [],
      failed: [],
      results: [],
    };
  }

  const detected = detectInstalledHarnesses(options);
  const requestedIds = Array.isArray(options.agents) && options.agents.length > 0
    ? new Set(options.agents)
    : null;
  const targets = detected.filter((h) => (requestedIds ? requestedIds.has(h.id) : h.detected));

  const execFn = options.execFile || runExec;
  const results = [];
  const synced = [];
  const failed = [];

  for (const harness of targets) {
    const args = ["init", ...harness.initFlags, "--auto-patch"];
    try {
      const { stdout, stderr } = await execFn(binaryPath, args, { timeoutMs: 15000 });
      if (harness.id === "pi" && (!isTestRun() || options.allowInTest)) {
        try {
          patchPiRtkExtension({ ...options, binaryPath });
        } catch {}
      }
      synced.push(harness.id);
      results.push({
        id: harness.id,
        name: harness.name,
        command: `rtk ${args.join(" ")}`,
        ok: true,
        output: (stdout || stderr || "Synced.").trim(),
      });
    } catch (err) {
      failed.push(harness.id);
      results.push({
        id: harness.id,
        name: harness.name,
        command: `rtk ${args.join(" ")}`,
        ok: false,
        output: err.message || String(err),
      });
    }
  }

  return {
    ok: failed.length === 0,
    synced,
    failed,
    results,
  };
}

function emptyCliStats(extra = {}) {
  return {
    available: false,
    source: null,
    totalCommands: 0,
    inputTokens: 0,
    outputTokens: 0,
    savedTokens: 0,
    savingsPct: 0,
    daily: [],
    topCommands: [],
    ...extra,
  };
}

function parseGainNumber(value) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return NaN;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : NaN;
}

function normalizeGainJson(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const summary = raw.summary ?? raw.total ?? raw;
  if (typeof summary !== "object" || Array.isArray(summary)) return null;

  const totalCommands = parseGainNumber(summary.total_commands ?? summary.commands ?? raw.total_commands);
  const inputTokens = parseGainNumber(summary.total_input ?? summary.input_tokens ?? summary.original_tokens ?? raw.input_tokens);
  const outputTokens = parseGainNumber(summary.total_output ?? summary.output_tokens ?? summary.filtered_tokens ?? raw.output_tokens);
  if (![totalCommands, inputTokens, outputTokens].every(Number.isSafeInteger)) return null;

  const savedTokens = parseGainNumber(
    summary.total_saved ?? summary.saved_tokens ?? summary.tokens_saved ?? raw.saved_tokens ?? Math.max(0, inputTokens - outputTokens),
  );
  if (!Number.isSafeInteger(savedTokens)) return null;
  const savingsPct = parseGainNumber(
    summary.avg_savings_pct ?? summary.savings_pct ?? summary.savings_percent ?? summary.reduction_pct ??
      (inputTokens > 0 ? (savedTokens / inputTokens) * 100 : 0),
  );
  if (!Number.isFinite(savingsPct)) return null;

  const daily = Array.isArray(raw.daily)
    ? raw.daily.map((d) => ({
        date: d.date || d.day || "",
        commands: Number(d.commands ?? d.count ?? 0) || 0,
        savedTokens: Number(d.saved_tokens ?? d.tokens_saved ?? 0) || 0,
      }))
    : [];

  const rawTop = raw.by_command || raw.commands || raw.top_commands || [];
  const topCommands = Array.isArray(rawTop)
    ? rawTop.slice(0, 10).map((c) => ({
        command: c.command || c.name || "unknown",
        count: Number(c.count ?? c.commands ?? 0) || 0,
        savedTokens: Number(c.saved_tokens ?? c.tokens_saved ?? 0) || 0,
      }))
    : [];

  return {
    available: true,
    source: "rtk-gain-json",
    totalCommands,
    inputTokens,
    outputTokens,
    savedTokens,
    savingsPct: Number(savingsPct.toFixed(1)),
    daily,
    topCommands,
  };
}

function readStatsFromSqlite(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    const targetTable = tables.find((t) => /command|history|exec|gain/i.test(t));
    if (!targetTable) return emptyCliStats({ source: "sqlite-empty" });

    const cols = db.prepare(`PRAGMA table_info(${targetTable})`).all().map((c) => c.name);
    const pick = (...candidates) => candidates.find((c) => cols.includes(c)) || null;
    const savedCol = pick("saved_tokens", "tokens_saved");
    const inCol = pick("input_tokens", "original_tokens", "raw_tokens");
    const outCol = pick("output_tokens", "filtered_tokens", "compressed_tokens");
    const cmdCol = pick("command", "cmd", "name");

    if (!savedCol && !(inCol && outCol)) return emptyCliStats({ source: "sqlite-unknown-schema" });

    const savedExpr = savedCol ? `COALESCE(SUM(${savedCol}), 0)` : `COALESCE(SUM(${inCol} - ${outCol}), 0)`;
    const inExpr = inCol ? `COALESCE(SUM(${inCol}), 0)` : "0";
    const outExpr = outCol ? `COALESCE(SUM(${outCol}), 0)` : "0";

    const row = db
      .prepare(`SELECT COUNT(*) AS cnt, ${inExpr} AS in_tok, ${outExpr} AS out_tok, ${savedExpr} AS saved_tok FROM ${targetTable}`)
      .get();

    const totalCommands = Number(row?.cnt || 0);
    const inputTokens = Number(row?.in_tok || 0);
    const outputTokens = Number(row?.out_tok || 0);
    const savedTokens = Number(row?.saved_tok || 0);
    const savingsPct = inputTokens > 0 ? Number(((savedTokens / inputTokens) * 100).toFixed(1)) : 0;

    let topCommands = [];
    if (cmdCol) {
      topCommands = db
        .prepare(
          `SELECT ${cmdCol} AS command, COUNT(*) AS count, ${savedExpr} AS saved_tokens FROM ${targetTable} GROUP BY ${cmdCol} ORDER BY saved_tokens DESC LIMIT 10`
        )
        .all()
        .map((r) => ({
          command: String(r.command || "unknown"),
          count: Number(r.count || 0),
          savedTokens: Number(r.saved_tokens || 0),
        }));
    }

    return {
      available: true,
      source: "rtk-history-db",
      totalCommands,
      inputTokens,
      outputTokens,
      savedTokens,
      savingsPct,
      daily: [],
      topCommands,
    };
  } finally {
    db.close();
  }
}

function mergeCliStats(parts) {
  const valid = parts.filter((p) => p && p.available);
  if (valid.length === 0) return emptyCliStats();
  if (valid.length === 1) return valid[0];

  let totalCommands = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let savedTokens = 0;
  const cmdMap = new Map();

  for (const part of valid) {
    totalCommands += Number(part.totalCommands || 0);
    inputTokens += Number(part.inputTokens || 0);
    outputTokens += Number(part.outputTokens || 0);
    savedTokens += Number(part.savedTokens || 0);
    for (const cmd of part.topCommands || []) {
      const key = String(cmd.command || "unknown");
      const prev = cmdMap.get(key) || { command: key, count: 0, savedTokens: 0 };
      prev.count += Number(cmd.count || 0);
      prev.savedTokens += Number(cmd.savedTokens || 0);
      cmdMap.set(key, prev);
    }
  }

  const savingsPct = inputTokens > 0 ? Number(((savedTokens / inputTokens) * 100).toFixed(1)) : 0;
  const topCommands = [...cmdMap.values()]
    .sort((a, b) => b.savedTokens - a.savedTokens)
    .slice(0, 10);

  return {
    available: true,
    source: valid.map((v) => v.source).filter(Boolean).join("+"),
    totalCommands,
    inputTokens,
    outputTokens,
    savedTokens,
    savingsPct,
    daily: valid[0].daily || [],
    topCommands,
  };
}

/**
 * Fetch token savings stats from rtk-ai/rtk (cached for 15s).
 * Prefers `rtk gain --all --format json`, falls back to `history.db`,
 * and includes isolated agy-zenith ACP profile databases.
 */
export async function getRtkCliStats(options = {}) {
  const now = Date.now();
  const cacheTtlMs = options.cacheTtlMs ?? 15000;
  if (!options.bypassCache && statsCache.data && now - statsCache.fetchedAt < cacheTtlMs) {
    return statsCache.data;
  }

  const parts = [];
  const binaryPath = findRtkBinary(options);
  const execFn = options.execFile || runExec;
  const primaryDbPath = getRtkDbPath(options);
  const exists = options.existsSync || existsSync;

  let primaryLoaded = false;
  if (binaryPath && (!isTestRun() || options.allowInTest)) {
    try {
      const { stdout } = await execFn(binaryPath, ["gain", "--all", "--format", "json"], { timeoutMs: 5000 });
      const parsed = JSON.parse(stdout);
      const normalized = normalizeGainJson(parsed);
      if (normalized) {
        parts.push(normalized);
        primaryLoaded = true;
      }
    } catch {}
  }

  if (!primaryLoaded && exists(primaryDbPath)) {
    try {
      parts.push(readStatsFromSqlite(primaryDbPath));
    } catch {}
  }

  for (const acpDb of getAcpRtkDbPaths(options)) {
    if (acpDb === primaryDbPath) continue;
    try {
      parts.push(readStatsFromSqlite(acpDb));
    } catch {}
  }

  const merged = mergeCliStats(parts);
  statsCache = { fetchedAt: now, data: merged };
  return merged;
}

function toTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeCliCommandEvent(row, origin = "host") {
  const inputTokens = Number(row.input_tokens ?? row.original_tokens ?? row.raw_tokens ?? 0) || 0;
  const outputTokens = Number(row.output_tokens ?? row.filtered_tokens ?? row.compressed_tokens ?? 0) || 0;
  const savedTokens = Number(row.saved_tokens ?? row.tokens_saved ?? (inputTokens - outputTokens)) || 0;
  const pct = inputTokens > 0 ? Number(((savedTokens / inputTokens) * 100).toFixed(1)) : 0;
  const tsMs = toTimestampMs(row.timestamp ?? row.created_at);
  return {
    id: `cli:${origin}:${row.id ?? row.invocation_id ?? tsMs}`,
    source: "cli",
    origin,
    timestamp: tsMs,
    command: String(row.rtk_cmd ?? row.command ?? row.cmd ?? row.name ?? "rtk"),
    inputTokens,
    outputTokens,
    savedTokens,
    savingsPct: pct,
  };
}

function readRecentCommandsFromSqlite(dbPath, origin = "host", limit = 40) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    const targetTable = tables.find((t) => /command|history|exec|gain/i.test(t));
    if (!targetTable) return [];

    const cols = db.prepare(`PRAGMA table_info(${targetTable})`).all().map((c) => c.name);
    const pick = (...candidates) => candidates.find((c) => cols.includes(c)) || null;
    const cmdCol = pick("rtk_cmd", "command", "cmd", "name");
    if (!cmdCol) return [];

    const tsCol = pick("timestamp", "created_at", "id");
    const idCol = pick("id");
    const inCol = pick("input_tokens", "original_tokens", "raw_tokens");
    const outCol = pick("output_tokens", "filtered_tokens", "compressed_tokens");
    const savedCol = pick("saved_tokens", "tokens_saved");

    const selectCols = [
      idCol ? `${idCol} AS id` : "NULL AS id",
      tsCol ? `${tsCol} AS timestamp` : "0 AS timestamp",
      `${cmdCol} AS rtk_cmd`,
      inCol ? `${inCol} AS input_tokens` : "0 AS input_tokens",
      outCol ? `${outCol} AS output_tokens` : "0 AS output_tokens",
      savedCol ? `${savedCol} AS saved_tokens` : "0 AS saved_tokens",
    ];
    const orderBy = idCol ? `${idCol} DESC` : tsCol ? `${tsCol} DESC` : "rowid DESC";
    const rows = db.prepare(`SELECT ${selectCols.join(", ")} FROM ${targetTable} ORDER BY ${orderBy} LIMIT ?`).all(limit);
    return rows.map((r) => normalizeCliCommandEvent(r, origin));
  } finally {
    db.close();
  }
}

let logsCache = { key: "", fetchedAt: 0, data: null };

/**
 * Fetch combined live RTK usage log entries from rtk-ai/rtk (CLI + ACP) and Gateway.
 */
export async function getRtkLiveLogs(options = {}) {
  const limit = Math.min(200, Math.max(1, Number(options.limit) || 40));
  const source = options.source === "cli" || options.source === "gateway" ? options.source : "all";
  const cacheKey = `${source}:${limit}`;
  const now = Date.now();
  const cacheTtlMs = options.cacheTtlMs ?? 2000;
  if (!options.bypassCache && logsCache.data && logsCache.key === cacheKey && now - logsCache.fetchedAt < cacheTtlMs) {
    return logsCache.data;
  }

  const events = [];
  const binaryPath = findRtkBinary(options);
  const execFn = options.execFile || runExec;
  const primaryDbPath = getRtkDbPath(options);
  const exists = options.existsSync || existsSync;

  if (source !== "gateway") {
    let primaryLoaded = false;
    if (binaryPath && (!isTestRun() || options.allowInTest)) {
      try {
        const { stdout } = await execFn(binaryPath, ["gain", "--history", "--format", "json"], { timeoutMs: 5000 });
        const parsed = JSON.parse(stdout);
        const rows = Array.isArray(parsed?.commands) ? parsed.commands.slice(0, limit) : [];
        for (const r of rows) events.push(normalizeCliCommandEvent(r, "host"));
        primaryLoaded = true;
      } catch {}
    }

    if (!primaryLoaded && exists(primaryDbPath)) {
      try {
        events.push(...readRecentCommandsFromSqlite(primaryDbPath, "host", limit));
      } catch {}
    }

    for (const acpDb of getAcpRtkDbPaths(options)) {
      if (acpDb === primaryDbPath) continue;
      const parts = acpDb.split(/[\\/]/);
      const acpIdx = parts.lastIndexOf("acp");
      const profileId = acpIdx !== -1 && parts[acpIdx + 1] ? parts[acpIdx + 1].slice(0, 8) : "acp";
      try {
        events.push(...readRecentCommandsFromSqlite(acpDb, `acp:${profileId}`, limit));
      } catch {}
    }
  }

  if (source !== "cli" && typeof options.getGatewayLogs === "function") {
    const gwRows = options.getGatewayLogs(limit) || [];
    for (const row of gwRows) {
      const savedTokens = Number(row.saved_tokens || 0);
      const inputTokens = Number(row.input_tokens || 0);
      const denom = inputTokens + savedTokens;
      const pct = denom > 0 ? Number(((savedTokens / denom) * 100).toFixed(1)) : 0;
      events.push({
        id: `gw:${row.id ?? row.timestamp}`,
        source: "gateway",
        origin: row.provider || "gateway",
        timestamp: toTimestampMs(row.timestamp),
        command: `${row.provider || "gateway"}/${row.model || "unknown"}`,
        inputTokens,
        outputTokens: Math.max(0, inputTokens),
        savedTokens,
        savingsPct: pct,
      });
    }
  }

  events.sort((a, b) => b.timestamp - a.timestamp);
  const result = {
    events: events.slice(0, limit),
    updatedAt: now,
  };
  logsCache = { key: cacheKey, fetchedAt: now, data: result };
  return result;
}
