import { existsSync } from "node:fs";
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
  let listAccounts = false;
  let passthrough = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (passthrough) { passthroughArgs.push(arg); continue; }
    if (arg === "--") { passthrough = true; continue; }
    if (arg === "--list-accounts") { listAccounts = true; continue; }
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
  return { accountSelector, listAccounts, passthroughArgs };
}

export function resolveAgyWrapperAccount(selector, { getAccounts: list = getAccounts, resolveActiveAccount: resolve = resolveActiveAccount } = {}) {
  const accounts = list();
  if (!selector) return resolve();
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
  for (const key of ["SSH_AUTH_SOCK", "PATH", "TERM", "LANG", "LC_ALL", "XDG_RUNTIME_DIR"]) {
    if (env[key] !== undefined) result[key] = env[key];
  }
  return result;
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
      else for (const account of accounts) {
        const status = (deps.getStatus || getAntigravityAcpProfileStatus)(account.id);
        stdout.write(`${active?.id === account.id ? "*" : " "} ${account.id}\t${account.name}\t${account.email || "—"}\t${account.enabled ? "enabled" : "disabled"}\t${status}\n`);
      }
      return 0;
    }
    const binary = await (deps.findAgyBinary || findAgyBinary)();
    if (!binary) { logError("Unable to find the agy executable. Install Agy or configure ZENITH_AGY_ACP_SERVER/PATH."); return 1; }
    const account = parsed.accountSelector
      ? resolveAgyWrapperAccount(parsed.accountSelector, { getAccounts: () => accounts, resolveActiveAccount: deps.resolveActiveAccount || resolveActiveAccount })
      : (deps.resolveActiveAccount || resolveActiveAccount)();
    if (!account) { logError(parsed.accountSelector ? `No Antigravity account matches '${parsed.accountSelector}'. Check --list-accounts.` : "No active Antigravity account. Log in to an account and set an active account in Zenith."); return 1; }
    if (!account.enabled) { logError(`Antigravity account '${account.name}' is disabled. Enable it in the Zenith dashboard or choose another account.`); return 1; }
    const hasLogin = (deps.accountHasLoginFile || accountHasLoginFile)(account.id);
    if (!hasLogin) { logError(`Antigravity account '${account.name}' has no login file. Log in to this account in the Zenith dashboard first.`); return 1; }
    const status = (deps.getStatus || getAntigravityAcpProfileStatus)(account.id);
    if (status === "suspended") { logError(`Antigravity account '${account.name}' is suspended. Use Google's official appeal path or choose another account.`); return 1; }
    const env = (deps.buildEnv || buildAgyWrapperEnv)(account, deps.envOptions || {});
    const result = await (deps.runChild || ((...args) => spawnAndWait(...args, deps.spawn || nodeSpawn)))(binary, parsed.passthroughArgs, { stdio: "inherit", cwd: process.cwd(), env });
    return Number.isInteger(result) ? result : 1;
  } catch (error) {
    logError(`Unable to run agy-zenith: ${error.message}`);
    return 1;
  }
}
