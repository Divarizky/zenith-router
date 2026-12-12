import { lstat, stat, realpath, mkdir, chmod, rm } from "node:fs/promises";
import { lstatSync } from "node:fs";
import { getAccounts, isValidAccountId, workerIdForAccount, accountIdFromWorkerId } from "./accounts.js";
import path from "node:path";
import os from "node:os";

let loaderOverride = null;
// Accounts whose first login is still running. They have folders and a derived worker
// but are not in the account list yet; the list entry is written only after a verified login.
const pendingAccountIds = new Set();
let discoveryPathsOverride = null;
let provisionRootOverride = null;

/** Test hook; runtime callers must never derive worker launch data from requests. */
export function setAntigravityAcpWorkerLoaderForTests(loader) {
  loaderOverride = typeof loader === "function" ? loader : null;
}

/** Isolate auto-discovery from host-installed binaries in unit tests. */
export function setAntigravityAcpAutoDiscoveryForTests(paths) {
  discoveryPathsOverride = Array.isArray(paths) ? paths.filter((item) => typeof item === "string") : null;
}

export function setAntigravityAcpProvisionRootForTests(rootPath) {
  provisionRootOverride = typeof rootPath === "string" && path.isAbsolute(rootPath) ? rootPath : null;
}

// Prefer the current agy CLI; retain compatibility with standalone ACP server builds.
const SERVER_NAMES = process.platform === "win32" ? ["agy.exe", "agy_acp_server.exe"] : ["agy", "agy_acp_server.par", "agy_acp_server"];

export function TOKEN_FILES(paths) { return [paths.agyCliTokenFile, paths.agyTokenFile, paths.tokenFile]; }

/** Fixed argv for a resolved binary; never derived from requests. */
export function serverArgsFor(binary) {
  if (typeof binary !== "string") return [];
  const name = binary.split(/[\\/]/).at(-1).toLowerCase();
  if (name === "agy" || name === "agy.exe") return ["acp"];
  return process.platform === "linux" && name === "agy_acp_server.par" ? ["--uid="] : [];
}

/** Fixed login argv for a resolved binary; agy CLI uses terminal auth (`acp --login`), standalone ACP servers use ACP authenticate. */
export function loginArgsFor(binary) {
  if (typeof binary !== "string") return [];
  const name = binary.split(/[\\/]/).at(-1).toLowerCase();
  if (name === "agy" || name === "agy.exe") return ["acp", "--login"];
  return serverArgsFor(binary);
}

export function loginModeFor(binary) {
  if (typeof binary !== "string") return "acp-authenticate";
  const name = binary.split(/[\\/]/).at(-1).toLowerCase();
  return name === "agy" || name === "agy.exe" ? "terminal" : "acp-authenticate";
}

/** Binary discovery remains constrained to trusted, absolute paths. */
function candidatePaths() {
  if (discoveryPathsOverride) return discoveryPathsOverride;
  const home = os.homedir();
  const candidates = [];
  if (process.env.ZENITH_AGY_ACP_SERVER && path.isAbsolute(process.env.ZENITH_AGY_ACP_SERVER)) candidates.push(process.env.ZENITH_AGY_ACP_SERVER);
  for (const name of SERVER_NAMES) {
    candidates.push(path.join(home, ".local", "bin", name), `/usr/local/bin/${name}`, `/usr/bin/${name}`);
    if (process.platform === "darwin") {
      candidates.push(`/opt/homebrew/bin/${name}`, `/Applications/Antigravity.app/Contents/Resources/app/bin/${name}`);
    }
  }
  // Android Studio ships the official server here; each directory is still checked by findAgyBinary (owner/mode/parent).
  const studio = path.join(home, ".android", "studio", "agent", "binaries", "antigravity-acp");
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const plat = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "windows" : "linux";
  for (const name of SERVER_NAMES) candidates.push(path.join(studio, `${plat}-${arch}`, name));
  const pathValue = process.env.PATH || "";
  for (const entry of pathValue.split(path.delimiter)) {
    if (!entry || !path.isAbsolute(entry)) continue;
    for (const name of SERVER_NAMES) candidates.push(path.join(entry, name));
  }
  return [...new Set(candidates)];
}

/**
 * Other-writable is never trusted. Group-writable is accepted only when the owner is this user and the
 * group is this user's own primary group, which is the default on Linux (umask 002, private user group).
 * Any other group could let someone else swap the binary.
 */
/**
 * Other-writable is never trusted. Group-writable is accepted only when the owner is this user and the
 * group is this user's own primary group, which is the default on Linux (umask 002, private user group).
 * On macOS (darwin), Homebrew/system directories like /opt/homebrew/bin and /usr/local/bin are commonly
 * 0775 owned by user/root with group admin (80) or wheel (0) while the user's primary gid is staff (20).
 */
export function isTrustedWriteMode(info, { platform = process.platform, isParent = false } = {}) {
  if (info.mode & 0o002) return false;
  if (!(info.mode & 0o020)) return true;
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (platform === "darwin") {
    const groups = process.getgroups?.() || [];
    if (uid !== undefined && info.uid === uid && (info.gid === gid || groups.includes(info.gid))) return true;
    if (isParent && info.uid === 0 && (info.gid === 0 || info.gid === 80)) return true;
    return false;
  }
  return uid !== undefined && info.uid === uid && info.gid === gid;
}

export function minimalRuntimeEnv(platform = process.platform) {
  if (platform === "win32") {
    const root = process.env.SystemRoot || "C:\\Windows";
    return { PATH: `${root}\\System32;${root}`, SYSTEMROOT: root };
  }
  const pathValue = platform === "darwin"
    ? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
    : "/usr/bin:/bin";
  const env = { PATH: pathValue, LANG: "C.UTF-8" };
  if (platform === "darwin" && process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return env;
}

export async function findAgyBinary() {
  for (const candidate of candidatePaths()) {
    if (!path.isAbsolute(candidate)) continue;
    try {
      const resolved = await realpath(candidate);
      const info = await stat(resolved);
      if (!info.isFile() || (process.platform !== "win32" && (!(info.mode & 0o111) || !isTrustedWriteMode(info)))) continue;
      if (process.platform !== "win32") {
        const parent = await stat(path.dirname(resolved));
        if (!parent.isDirectory() || !isTrustedWriteMode(parent, { isParent: true })) continue;
      }
      return resolved;
    } catch {}
  }
  return null;
}

function accountsRoot() {
  return provisionRootOverride || path.join(os.homedir(), ".config", "zenith-router", "acp");
}

/** Per-account isolated folder layout. Only call with a validated hex account ID. */
export function accountPaths(accountId) {
  if (!isValidAccountId(accountId)) throw new Error("invalid account id");
  const root = path.join(accountsRoot(), accountId);
  const home = path.join(root, "home");
  return { root, home, run: path.join(home, "run"), appdata: path.join(root, "appdata"), workspace: path.join(root, "workspace"),
    tokenFile: path.join(home, ".gemini", "antigravity-acp", "acp_token.json"),
    agyTokenFile: path.join(home, ".gemini", "oauth_creds.json"),
    agyCliTokenFile: path.join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token"),
    businessTokenFile: path.join(home, ".gemini", "antigravity-acp", "acp_business_token.json") };
}

/** Workers are always derived from accounts; only a test loader replaces that. */
export function isDerivedWorkerMode() {
  return !loaderOverride;
}

/** Marks an account id as mid-login so its worker resolves before it is listed. */
export function registerPendingAntigravityAcpAccount(accountId) {
  if (!isValidAccountId(accountId)) return false;
  pendingAccountIds.add(accountId);
  return true;
}

export function unregisterPendingAntigravityAcpAccount(accountId) {
  pendingAccountIds.delete(accountId);
}

export function isPendingAntigravityAcpAccount(accountId) {
  return pendingAccountIds.has(accountId);
}

export function resetAntigravityAcpWorkerStateForTests() {
  pendingAccountIds.clear();
}

/** Login state from file presence/size only; the token contents are never read. */
export function accountHasLoginFile(accountId) {
  const paths = accountPaths(accountId);
  for (const file of TOKEN_FILES(paths)) {
    try {
      const info = lstatSync(file);
      if (info.isFile() && info.size > 0) return true;
    } catch {}
  }
  return false;
}

/** Environment for an isolated worker; GEMINI_HOME and file storage keep Agy state inside the account folder. */
export function workerRuntimeEnv(worker) {
  if (!worker?.isolatedHome) return {};
  const env = {
    HOME: worker.isolatedHome,
    GEMINI_HOME: path.join(worker.isolatedHome, ".gemini"),
    AGY_ACP_FORCE_FILE_STORAGE: "1",
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
  };
  if (process.platform === "win32") {
    env.USERPROFILE = worker.isolatedHome;
    if (worker.appData) env.APPDATA = worker.appData;
  }
  if (process.platform === "linux") {
    env.DBUS_SESSION_BUS_ADDRESS = "disabled:";
    env.XDG_RUNTIME_DIR = path.join(worker.isolatedHome, "run");
  }
  return env;
}

async function ensureAccountDirs(accountId) {
  const paths = accountPaths(accountId);
  const base = accountsRoot();
  const home = os.homedir();
  const ancestors = provisionRootOverride ? [] : [path.join(home, ".config"), path.join(home, ".config", "zenith-router")];
  const directories = [...ancestors, base, paths.root, paths.home, paths.run, paths.appdata, paths.workspace];
  try {
    // Reject pre-existing links and non-directories before mkdir/chmod can follow or modify them.
    for (const dir of directories) {
      try {
        const info = await lstat(dir);
        if (info.isSymbolicLink() || !info.isDirectory()) return null;
      } catch (error) {
        if (error?.code !== "ENOENT") return null;
      }
    }
    for (const dir of directories) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const info = await lstat(dir);
      if (info.isSymbolicLink() || !info.isDirectory()) return null;
      if (!ancestors.includes(dir) && process.platform !== "win32") await chmod(dir, 0o700);
    }
    const baseReal = await realpath(base);
    const prefix = baseReal.endsWith(path.sep) ? baseReal : `${baseReal}${path.sep}`;
    for (const dir of [paths.root, paths.home, paths.appdata, paths.workspace]) {
      if (!(await realpath(dir)).startsWith(prefix)) return null;
    }
  } catch { return null; }
  return paths;
}

/** Creates the isolated folders for a new account (no login happens here). */
export async function provisionAntigravityAcpAccountDirs(accountId) {
  return Boolean(await ensureAccountDirs(accountId));
}

/** Removes token files first, then the account folder. Refuses anything that is not a real directory below the accounts root. */
export async function removeAntigravityAcpAccountDirs(accountId) {
  const { drainPool } = await import("./pool.js");
  await drainPool(accountId);
  const paths = accountPaths(accountId);
  try {
    const info = await lstat(paths.root);
    if (info.isSymbolicLink() || !info.isDirectory()) return false;
  } catch (error) {
    return error?.code === "ENOENT";
  }
  try {
    for (const file of TOKEN_FILES(paths)) await rm(file, { force: true });
    await rm(paths.businessTokenFile, { force: true });
    await rm(paths.root, { recursive: true, force: true });
    return true;
  } catch { return false; }
}

async function deriveAccountWorker(accountId, agy) {
  const paths = await ensureAccountDirs(accountId);
  if (!paths) return null;
  return Object.freeze({
    workerId: workerIdForAccount(accountId), namespace: workerIdForAccount(accountId), launcher: agy,
    launcherArgs: Object.freeze(serverArgsFor(agy)),
    loginLauncher: agy,
    loginLauncherArgs: Object.freeze(loginArgsFor(agy)),
    loginMode: loginModeFor(agy),
    authMethodId: "oauth-personal",
    workspace: paths.workspace, isolatedHome: paths.home, appData: paths.appdata,
  });
}

async function deriveAccountWorkers(onlyAccountId = null) {
  const agy = await findAgyBinary();
  if (!agy) return [];
  const ids = new Set(getAccounts().map((account) => account.id));
  for (const id of pendingAccountIds) ids.add(id);
  const workers = [];
  for (const id of ids) {
    if (onlyAccountId !== null && id !== onlyAccountId) continue;
    const worker = await deriveAccountWorker(id, agy);
    if (worker) workers.push(worker);
  }
  return workers;
}

async function loadWorkers(onlyAccountId = null) {
  if (loaderOverride) return loaderOverride();
  return deriveAccountWorkers(onlyAccountId);
}

export async function getAntigravityAcpWorkers() {
  const workers = await loadWorkers();
  return workers.map((worker) => ({ ...worker }));
}

export async function getAntigravityAcpWorker(workerId) {
  if (typeof workerId !== "string") return null;
  // Only workers derived from a listed or mid-login account are resolvable.
  const only = loaderOverride ? null : accountIdFromWorkerId(workerId);
  if (!loaderOverride && !only) return null;
  const workers = await loadWorkers(only);
  return workers.find((worker) => worker.workerId === workerId) || null;
}

/**
 * Verifies worker allowlist membership, binary trustworthiness (not group/other-writable),
 * and isolated directory existence and 0700 permissions.
 */
export async function verifyAntigravityAcpWorkerHealth(workerId) {
  if (typeof workerId !== "string" || !workerId) {
    return { ok: false, reason: "invalid_worker_id" };
  }
  const accountId = accountIdFromWorkerId(workerId);
  if (!loaderOverride && !accountId) {
    return { ok: false, reason: "invalid_worker_id" };
  }
  if (accountId) {
    const paths = accountPaths(accountId);
    for (const dir of [paths.root, paths.home, paths.run, paths.workspace]) {
      try {
        const info = await lstat(dir);
        if (info.isSymbolicLink() || !info.isDirectory()) {
          return { ok: false, reason: "invalid_isolated_dir" };
        }
        if (process.platform !== "win32" && (info.mode & 0o777) !== 0o700) {
          return { ok: false, reason: "invalid_isolated_dir" };
        }
      } catch {
        return { ok: false, reason: "invalid_isolated_dir" };
      }
    }
  }
  const worker = await getAntigravityAcpWorker(workerId);
  if (!worker) {
    return { ok: false, reason: "worker_not_found" };
  }
  if (!worker.launcher || typeof worker.launcher !== "string") {
    return { ok: false, reason: "missing_binary" };
  }
  try {
    const resolved = await realpath(worker.launcher);
    const info = await stat(resolved);
    if (!info.isFile() || (process.platform !== "win32" && (!(info.mode & 0o111) || !isTrustedWriteMode(info)))) {
      return { ok: false, reason: "unsafe_binary" };
    }
    if (process.platform !== "win32") {
      const parent = await stat(path.dirname(resolved));
      if (!parent.isDirectory() || !isTrustedWriteMode(parent, { isParent: true })) {
        return { ok: false, reason: "unsafe_binary" };
      }
    }
  } catch {
    return { ok: false, reason: "unsafe_binary" };
  }
  return { ok: true, worker };
}
