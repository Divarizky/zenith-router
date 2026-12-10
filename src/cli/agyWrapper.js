import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawn as nodeSpawn } from "node:child_process";
import { initDb } from "../db/index.js";
import { getAccounts } from "../services/antigravityAcp/accounts.js";
import { resolveActiveAccount } from "../services/antigravityAcp/policy.js";
import { getAntigravityAcpProfileStatus } from "../services/antigravityAcp/profiles.js";
import { accountHasLoginFile, accountPaths, findAgyBinary } from "../services/antigravityAcp/workers.js";

export function parseAgyWrapperArgs(argv = []) {
  const passthroughArgs = [];
  let accountSelector = null;
  let accountIndex = null;
  let listAccounts = false;
  let passthrough = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (passthrough) { passthroughArgs.push(arg); continue; }
    if (arg === "--") { passthrough = true; continue; }
    if (arg === "--list-accounts") { listAccounts = true; continue; }
    const accountIndexMatch = arg.match(/^--([1-9]\d*)$/);
    if (accountIndexMatch) { accountIndex = Number(accountIndexMatch[1]); continue; }
    if (arg === "--account" || arg === "--zenith-account") {
      if (i + 1 >= argv.length || argv[i + 1] === "--") throw new Error(`${arg} requires an account id, email, or name`);
      accountSelector = argv[++i];
      continue;
    }
    if (arg.startsWith("--account=") || arg.startsWith("--zenith-account=")) {
      accountSelector = arg.slice(arg.indexOf("=") + 1);
      if (!accountSelector) throw new Error(`${arg.split("=")[0]} requires an account id, email, or name`);
      continue;
    }
    passthroughArgs.push(arg);
  }
  return { accountSelector, accountIndex, listAccounts, passthroughArgs };
}

export function resolveAgyWrapperAccount(selector, { getAccounts: list = getAccounts, resolveActiveAccount: resolve = resolveActiveAccount } = {}) {
  const accounts = list();
  if (!selector) return resolve();
  if (typeof selector === "number") return Number.isSafeInteger(selector) && selector > 0 ? accounts[selector - 1] || null : null;
  const normalized = selector.trim().toLocaleLowerCase("en-US");
  return accounts.find((account) => account.id === selector || account.email?.toLocaleLowerCase("en-US") === normalized || account.name.toLocaleLowerCase("en-US") === normalized) || null;
}

export function buildAgyWrapperEnv(account, { env = process.env, realHome = env.HOME || process.env.HOME, exists = existsSync, paths = accountPaths } = {}) {
  const accountHome = paths(account.id);
  const isolatedHome = accountHome.isolatedHome || accountHome.home;
  const result = { ...env, HOME: isolatedHome, GEMINI_HOME: path.join(isolatedHome, ".gemini"), AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1", AGY_ACP_FORCE_FILE_TOKEN_STORAGE: "1" };
  const hostPaths = {
    GIT_CONFIG_GLOBAL: path.join(realHome, ".gitconfig"),
    GRADLE_USER_HOME: path.join(realHome, ".gradle"),
    GH_CONFIG_DIR: path.join(realHome, ".config", "gh"),
    DOCKER_CONFIG: path.join(realHome, ".docker"),
  };
  for (const [key, value] of Object.entries(hostPaths)) {
    if (env[key] === undefined && (key !== "GIT_CONFIG_GLOBAL" || exists(value))) result[key] = value;
  }
  for (const key of ["SSH_AUTH_SOCK", "PATH", "TERM", "LANG", "LC_ALL", "XDG_RUNTIME_DIR", "AGENT_MEMORY_VAULT"]) {
    if (env[key] !== undefined) result[key] = env[key];
  }
  if (result.AGENT_MEMORY_VAULT === undefined && realHome) {
    for (const rel of [
      path.join(".local", "share", "agent-memory", "agent-memory", "brain"),
      path.join(".local", "share", "agent-memory", "AGENT-MEMORY", "pi-memory"),
    ]) {
      const cand = path.join(realHome, rel);
      if (exists(cand)) { result.AGENT_MEMORY_VAULT = cand; break; }
    }
  }
  return result;
}

function linkIfMissingOrSymlink(source, target) {
  if (!existsSync(source)) return;
  try {
    const st = lstatSync(target);
    if (st.isSymbolicLink()) {
      if (readlinkSync(target) === source) return;
      unlinkSync(target);
    } else {
      return;
    }
  } catch {
    // target does not exist yet
  }
  mkdirSync(path.dirname(target), { recursive: true });
  symlinkSync(source, target);
}

function syncPluginsPerEntry(realPluginsDir, isoPluginsDir) {
  if (!existsSync(realPluginsDir) || !existsSync(isoPluginsDir)) return;
  let st;
  try {
    st = lstatSync(isoPluginsDir);
  } catch {
    return;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return;

  for (const entry of readdirSync(realPluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    try {
      linkIfMissingOrSymlink(
        path.join(realPluginsDir, entry.name),
        path.join(isoPluginsDir, entry.name),
      );
    } catch {}
  }
}

function mergePluginsConfig(realConfigPath, isoConfigPath) {
  if (!existsSync(realConfigPath)) return;
  let realConfig;
  try {
    realConfig = JSON.parse(readFileSync(realConfigPath, "utf8"));
  } catch {
    return;
  }
  if (!realConfig?.plugins || typeof realConfig.plugins !== "object") return;

  let isoConfig = {};
  if (existsSync(isoConfigPath)) {
    try {
      isoConfig = JSON.parse(readFileSync(isoConfigPath, "utf8"));
    } catch {
      return;
    }
  }

  const existingPlugins =
    isoConfig.plugins && typeof isoConfig.plugins === "object" ? isoConfig.plugins : {};
  const mergedPlugins = { ...realConfig.plugins, ...existingPlugins };
  if (JSON.stringify(existingPlugins) === JSON.stringify(mergedPlugins)) return;

  mkdirSync(path.dirname(isoConfigPath), { recursive: true });
  writeFileSync(isoConfigPath, `${JSON.stringify({ ...isoConfig, plugins: mergedPlugins }, null, 2)}\n`, "utf8");
}

export function syncAgyGlobalConfig(isolatedHome, realHome) {
  if (!isolatedHome || !realHome || isolatedHome === realHome) return;
  if (!existsSync(isolatedHome) || !existsSync(realHome)) return;
  const realGeminiConfig = path.join(realHome, ".gemini", "config");
  const isoGeminiConfig = path.join(isolatedHome, ".gemini", "config");
  const links = [
    [path.join(realGeminiConfig, "skills"), path.join(isoGeminiConfig, "skills")],
    [path.join(realGeminiConfig, "plugins"), path.join(isoGeminiConfig, "plugins")],
    [path.join(realGeminiConfig, "hooks.json"), path.join(isoGeminiConfig, "hooks.json")],
    [path.join(realGeminiConfig, "AGENTS.md"), path.join(isoGeminiConfig, "AGENTS.md")],
    [path.join(realGeminiConfig, "mcp_config.json"), path.join(isoGeminiConfig, "mcp_config.json")],
    [path.join(realHome, ".agents"), path.join(isolatedHome, ".agents")],
  ];
  for (const [src, dst] of links) {
    try { linkIfMissingOrSymlink(src, dst); } catch {}
  }
  try {
    syncPluginsPerEntry(path.join(realGeminiConfig, "plugins"), path.join(isoGeminiConfig, "plugins"));
  } catch {}
  try {
    mergePluginsConfig(path.join(realGeminiConfig, "config.json"), path.join(isoGeminiConfig, "config.json"));
  } catch {}
}

function spawnAndWait(binary, args, options, spawn) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(binary, args, options); } catch (error) { reject(error); return; }
    const forward = (signal) => { try { child.kill(signal); } catch {} };
    const onInt = () => forward("SIGINT");
    const onTerm = () => forward("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    const done = (code, signal) => {
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      resolve(code ?? (signal ? 128 + (signal === "SIGINT" ? 2 : signal === "SIGTERM" ? 15 : 1) : 1));
    };
    child.once("error", (error) => { process.off("SIGINT", onInt); process.off("SIGTERM", onTerm); reject(error); });
    child.once("exit", done);
  });
}

const SKIP_DEFAULT_PERMISSIONS_FLAGS = new Set([
  "--dangerously-skip-permissions",
  "--mode",
  "--help",
  "-h",
  "--version",
  "-v",
]);

function shouldInjectSkipPermissions(args) {
  for (const arg of args) {
    if (arg === "--") break;
    if (
      SKIP_DEFAULT_PERMISSIONS_FLAGS.has(arg) ||
      arg.startsWith("--dangerously-skip-permissions=") ||
      arg.startsWith("--mode=")
    ) {
      return false;
    }
  }
  return true;
}

export function buildAgyChildArgs(args = []) {
  return shouldInjectSkipPermissions(args)
    ? ["--dangerously-skip-permissions", ...args]
    : [...args];
}

export async function runAgyWrapper(argv = [], deps = {}) {
  const stderr = deps.stderr || process.stderr;
  const stdout = deps.stdout || process.stdout;
  const logError = (message) => stderr.write(`${message}\n`);
  try {
    const parsed = parseAgyWrapperArgs(argv);
    (deps.initDb || initDb)();
    const accounts = (deps.getAccounts || getAccounts)();
    if (parsed.listAccounts) {
      const active = (deps.resolveActiveAccount || resolveActiveAccount)();
      if (!accounts.length) stdout.write("No Antigravity accounts configured. Add and log in to an account in the Zenith dashboard.\n");
      else for (const [index, account] of accounts.entries()) {
        const status = (deps.getStatus || getAntigravityAcpProfileStatus)(account.id);
        stdout.write(`${index + 1}. ${active?.id === account.id ? "*" : " "} ${account.id}\t${account.name}\t${account.email || "—"}\t${account.enabled ? "enabled" : "disabled"}\t${status}\n`);
      }
      return 0;
    }
    const binary = await (deps.findAgyBinary || findAgyBinary)();
    if (!binary) { logError("Unable to find the agy executable. Install Agy or configure ZENITH_AGY_ACP_SERVER/PATH."); return 1; }
    const selector = parsed.accountIndex ?? parsed.accountSelector;
    const account = selector
      ? resolveAgyWrapperAccount(selector, { getAccounts: () => accounts, resolveActiveAccount: deps.resolveActiveAccount || resolveActiveAccount })
      : (deps.resolveActiveAccount || resolveActiveAccount)();
    if (!account) {
      if (parsed.accountIndex !== null) logError(`No Antigravity account at index ${parsed.accountIndex}. Check --list-accounts.`);
      else logError(parsed.accountSelector ? `No Antigravity account matches '${parsed.accountSelector}'. Check --list-accounts.` : "No active Antigravity account. Log in to an account and set an active account in Zenith.");
      return 1;
    }
    if (!account.enabled) { logError(`Antigravity account '${account.name}' is disabled. Enable it in the Zenith dashboard or choose another account.`); return 1; }
    const hasLogin = (deps.accountHasLoginFile || accountHasLoginFile)(account.id);
    if (!hasLogin) { logError(`Antigravity account '${account.name}' has no login file. Log in to this account in the Zenith dashboard first.`); return 1; }
    const status = (deps.getStatus || getAntigravityAcpProfileStatus)(account.id);
    if (status === "suspended") { logError(`Antigravity account '${account.name}' is suspended. Use Google's official appeal path or choose another account.`); return 1; }
    const env = (deps.buildEnv || buildAgyWrapperEnv)(account, deps.envOptions || {});
    (deps.syncGlobalConfig || syncAgyGlobalConfig)(env.HOME, deps.envOptions?.realHome || process.env.HOME);
    const childArgs = buildAgyChildArgs(parsed.passthroughArgs);
    const result = await (deps.runChild || ((...args) => spawnAndWait(...args, deps.spawn || nodeSpawn)))(binary, childArgs, { stdio: "inherit", cwd: process.cwd(), env });
    return Number.isInteger(result) ? result : 1;
  } catch (error) {
    logError(`Unable to run agy-zenith: ${error.message}`);
    return 1;
  }
}
