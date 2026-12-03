import { workerIdForAccount } from "./accounts.js";
import { createAntigravityAcpClient } from "./client.js";
import { createAntigravityAcpTransport } from "./transport.js";
import { getAntigravityAcpBucketLimits, markAntigravityAcpAccountLimited, releaseAntigravityAcpAccountLimit, saveAntigravityAcpProfileQuota } from "./profiles.js";
import { parseGroupModelsNote, normalizeGroupKey, bucketForModel } from "./buckets.js";
import { recordAntigravityAcpAccountCatalog, probeSessionPerModelThinking } from "./catalog.js";
import { openAcpSession } from "./session.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { findAgyBinary, getAntigravityAcpWorker, workerRuntimeEnv } from "./workers.js";

const execFileAsync = promisify(execFile);
const MINIMAL_ENV = Object.freeze(process.platform === "win32"
  ? { PATH: `${process.env.SystemRoot || "C:\\Windows"}\\System32;${process.env.SystemRoot || "C:\\Windows"}`, SYSTEMROOT: process.env.SystemRoot || "C:\\Windows" }
  : { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" });

// Port of Troupe's antigravity_quota_message: the agent reports an exhausted quota as plain text.
const QUOTA_TITLE = "Usage Limit Reached";
const QUOTA_BODY = "You have reached your current quota for this period.";
export const DEFAULT_LIMIT_MS = 5 * 3_600_000;
const UNIT_MS = { day: 86_400_000, hour: 3_600_000, hr: 3_600_000, minute: 60_000, min: 60_000, second: 1000, sec: 1000 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function sentence(text) {
  const t = text.trim();
  const m = t.match(/\.(\s|$)/);
  return (m ? t.slice(0, m.index) : t).trim();
}

function relativeReset(text) {
  let total = 0;
  let parts = 0;
  for (const part of text.split(",").flatMap((p) => p.split(" and ")).map((p) => p.trim()).filter(Boolean)) {
    const words = part.split(/\s+/);
    if (words.length !== 2 || !/^\d+$/.test(words[0])) return null;
    const unit = UNIT_MS[words[1].toLowerCase().replace(/s$/, "")];
    if (!unit) return null;
    total += Number(words[0]) * unit;
    parts += 1;
  }
  return parts > 0 && Number.isSafeInteger(total) ? total : null;
}

function absoluteReset(text) {
  const m = text.trim().match(/^(\w{3})\w*\s+(\d{1,2}),\s*(\d{4})\s+(\d{1,2}):(\d{2})\s*UTC$/i);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  if (month < 0) return null;
  const at = Date.UTC(Number(m[3]), month, Number(m[2]), Number(m[4]), Number(m[5]));
  return Number.isFinite(at) ? at : null;
}

/** Parses date string (e.g. 'Dec 04, 2026, 04:12 UTC' or ISO) into ISO string UTC. */
export function parseResetTimestamp(text) {
  if (typeof text !== "string") return null;
  const t = text.trim();
  // Match format: Dec 04, 2026, 04:12 UTC or Dec 04, 2026 04:12 UTC
  const m = t.match(/^(\w{3})\w*\s+(\d{1,2}),?\s*(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*UTC$/i);
  if (m) {
    const month = MONTHS.indexOf(m[1].toLowerCase());
    if (month >= 0) {
      const ms = Date.UTC(Number(m[3]), month, Number(m[2]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }
  // Agy's standalone CLI reports local wall-clock timestamps, including named
  // Antigravity time zones and numeric offsets. Convert them explicitly rather
  // than relying on the host's locale/time-zone database.
  const local = t.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(WIB|WITA|WIT|UTC|GMT|[+-]\d{2}:?\d{2})$/i);
  if (local) {
    const year = Number(local[1]);
    const month = Number(local[2]);
    const day = Number(local[3]);
    const hour = Number(local[4]);
    const minute = Number(local[5]);
    const second = Number(local[6] || 0);
    if (year === 1970 && month === 1 && day === 1) return null;
    let offsetMinutes = 0;
    const zone = local[7].toUpperCase();
    if (zone === "WIB") offsetMinutes = 7 * 60;
    else if (zone === "WITA") offsetMinutes = 8 * 60;
    else if (zone === "WIT") offsetMinutes = 9 * 60;
    else if (zone !== "UTC" && zone !== "GMT") {
      const sign = zone[0] === "-" ? -1 : 1;
      const digits = zone.slice(1).replace(":", "");
      offsetMinutes = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
    }
    const ms = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  const parsed = Date.parse(t);
  if (!Number.isNaN(parsed)) {
    const date = new Date(parsed);
    if (date.getUTCFullYear() === 1970 && date.getUTCMonth() === 0 && date.getUTCDate() === 1) return null;
    return date.toISOString();
  }
  return null;
}

/**
 * Parses markdown reply from ACP `/usage` command.
 * Adopts Troupe antigravity_agent/usage/report.rs pattern.
 *
 * Looks for `### Quota Limits` section and parses nested markdown list:
 * - Top-level: group (`- **Gemini Models**`)
 * - Sub-item: bucket (`  - **Weekly Limit Remaining:** 100% remaining (resets Dec 04, 2026, 04:12 UTC)`)
 */
export function parseAntigravityAcpUsageReply(text) {
  if (typeof text !== "string") return { windows: [], groupModels: {}, notes: null };

  // Standalone `agy -p /usage` emits a compact table rather than ACP markdown.
  // Keep this deliberately line-oriented: group names contain spaces, while the
  // bucket and percentage columns have stable markers.
  const tableWindows = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^(.+?)\s+(Weekly Limit|Five Hour Limit)\s+Remaining\s+(\d+(?:\.\d+)?)%\s+(.+)$/i);
    if (!match) continue;
    const group = match[1].trim();
    const rawBucket = match[2].toLowerCase().startsWith("weekly") ? "weekly" : "5h";
    const remainingPercent = Number(match[3]);
    if (!Number.isFinite(remainingPercent)) continue;
    tableWindows.push({
      label: `${group} · ${rawBucket === "weekly" ? "Weekly" : "5h"}`,
      group,
      groupKey: normalizeGroupKey(group),
      bucket: rawBucket,
      remainingPercent,
      usedPercent: Math.max(0, 100 - remainingPercent),
      resetsAt: parseResetTimestamp(match[4].trim()),
    });
  }
  if (tableWindows.length > 0) return { windows: tableWindows, groupModels: {}, notes: null };

  const headingIdx = text.search(/^###\s+Quota Limits/m);
  if (headingIdx === -1) {
    const trimmed = text.trim();
    return { windows: [], groupModels: {}, notes: trimmed.length > 0 ? trimmed : null };
  }

  // Extract from `### Quota Limits` until next `### ` heading or end of string
  const afterHeading = text.slice(headingIdx);
  const nextHeadingIdx = afterHeading.slice(1).search(/^###\s+/m);
  const section = nextHeadingIdx === -1 ? afterHeading : afterHeading.slice(0, nextHeadingIdx + 1);

  const lines = section.split(/\r?\n/);
  const windows = [];
  const groupModels = {};
  let currentGroup = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Group line: e.g. "- **Gemini Models**" or "- **Claude and GPT models**"
    const groupMatch = line.match(/^-\s+\*\*([^*]+)\*\*/);
    if (groupMatch) {
      currentGroup = groupMatch[1].trim();
      continue;
    }

    // Check for "*(Models within this group: ...)*" note
    const noteModels = parseGroupModelsNote(line);
    if (noteModels && currentGroup) {
      const gKey = normalizeGroupKey(currentGroup);
      groupModels[gKey] = [...(groupModels[gKey] || []), ...noteModels];
      continue;
    }

    // Skip italic notes e.g. "*(Models within this group: ...)*" or "*Models within..."
    if (/^\s*\*\([^*]+\)\*/.test(line) || /^\s*\*Models within/i.test(line)) {
      continue;
    }

    // Bucket sub-item line: e.g. "  - **Weekly Limit Remaining:** 100% remaining (resets Dec 04, 2026, 04:12 UTC)"
    // or "  - **Five Hour Limit Remaining:** 20% used (resets ...)"
    const itemMatch = line.match(/^\s+-\s+\*\*([^*:]+):?\*\*:?\s*(.*)$/);
    if (itemMatch && currentGroup) {
      let rawBucket = itemMatch[1].trim();
      const rawDetail = itemMatch[2].trim();

      // Clean bucket name (e.g. "Weekly Limit Remaining" -> "Weekly Limit")
      const bucket = rawBucket.replace(/\s+Remaining$/i, "").trim();

      // Extract percentage: "100% remaining" or "20% used" or "80%"
      let remainingPercent = null;
      let usedPercent = null;

      const remMatch = rawDetail.match(/(\d+(?:\.\d+)?)\s*%\s*remaining/i);
      const usedMatch = rawDetail.match(/(\d+(?:\.\d+)?)\s*%\s*used/i);
      const simplePctMatch = rawDetail.match(/(\d+(?:\.\d+)?)\s*%/);

      if (remMatch) {
        remainingPercent = parseFloat(remMatch[1]);
        usedPercent = Math.max(0, 100 - remainingPercent);
      } else if (usedMatch) {
        usedPercent = parseFloat(usedMatch[1]);
        remainingPercent = Math.max(0, 100 - usedPercent);
      } else if (simplePctMatch) {
        remainingPercent = parseFloat(simplePctMatch[1]);
        usedPercent = Math.max(0, 100 - remainingPercent);
      }

      // Extract reset date: "(resets Dec 04, 2026, 04:12 UTC)"
      let resetsAt = null;
      const resetMatch = rawDetail.match(/\(resets?\s+([^)]+)\)/i);
      if (resetMatch) {
        resetsAt = parseResetTimestamp(resetMatch[1]);
      }

      if (remainingPercent !== null) {
        const groupKey = normalizeGroupKey(currentGroup);
        windows.push({
          label: `${currentGroup} · ${bucket}`,
          group: currentGroup,
          groupKey,
          bucket,
          remainingPercent,
          usedPercent,
          resetsAt,
        });
      }
    }
  }

  return { windows, groupModels, notes: null };
}

/** Returns `{ resetAt }` (epoch ms or null when not reported) for a quota message, else null. */
export function parseAntigravityQuotaMessage(text, nowMs = Date.now()) {
  if (typeof text !== "string") return null;
  const t = text.trim();
  if (!t.startsWith(QUOTA_TITLE) || !t.includes(QUOTA_BODY)) return null;
  let resetAt = null;
  const rel = t.indexOf("reset in ");
  const abs = t.indexOf("reset on ");
  if (rel >= 0) {
    const ms = relativeReset(sentence(t.slice(rel + 9)));
    resetAt = ms === null ? null : nowMs + ms;
  } else if (abs >= 0) {
    resetAt = absoluteReset(sentence(t.slice(abs + 9)));
  }
  return { resetAt };
}

export const DEFAULT_QUOTA_TTL_MS = 300_000;
export const DEFAULT_QUOTA_TIMEOUT_MS = 30_000;

const quotaCache = new Map();
const inFlightProbes = new Map();

function defaultCreateClient(workerId, options) {
  return createAntigravityAcpClient(workerId, createAntigravityAcpTransport, options);
}

async function defaultRunCliUsage(accountId, { signal, timeoutMs }) {
  const binary = await findAgyBinary();
  if (!binary) return "";
  const worker = await getAntigravityAcpWorker(workerIdForAccount(accountId));
  if (!worker) return "";
  const result = await execFileAsync(binary, ["-p", "/usage"], {
    cwd: worker.workspace,
    env: { ...MINIMAL_ENV, ...workerRuntimeEnv(worker) },
    encoding: "utf8",
    timeout: timeoutMs,
    signal,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  return typeof result?.stdout === "string" ? result.stdout : "";
}

function isQuotaLimitError(err) {
  if (!err) return false;
  const code = err.code ?? err.rpcCode;
  const msg = String(err.message || err || "");
  if (parseAntigravityQuotaMessage(msg)) return true;
  if (code === -32000 && /quota|limit|rate/i.test(msg)) return true;
  return false;
}

export function getAntigravityAcpCachedQuota(accountId, { ttlMs = DEFAULT_QUOTA_TTL_MS, nowMs = Date.now() } = {}) {
  const entry = quotaCache.get(accountId);
  if (!entry) return null;
  if (nowMs - entry.checkedAt >= ttlMs) return null;
  return entry;
}

export function clearAntigravityAcpQuotaCacheForTests() {
  quotaCache.clear();
  inFlightProbes.clear();
}

export async function inspectAntigravityAcpAccountQuota(
  accountId,
  {
    mode = "quota",
    createClient = defaultCreateClient,
    timeoutMs = DEFAULT_QUOTA_TIMEOUT_MS,
    ttlMs = DEFAULT_QUOTA_TTL_MS,
    force = false,
    allowUsageCommand = false,
    runCliUsage = defaultRunCliUsage,
  } = {},
) {
  if (!force) {
    const cached = getAntigravityAcpCachedQuota(accountId, { ttlMs });
    if (cached) return cached;
  }

  const flightKey = `${accountId}:${allowUsageCommand ? "usage" : "passive"}`;
  if (inFlightProbes.has(flightKey)) {
    return inFlightProbes.get(flightKey);
  }

  const probePromise = (async () => {
    const controller = new AbortController();
    let client = null;
    let timedOut = false;
    let timer = null;

    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("timeout"));
        resolve({ status: "unknown", reason: "timeout", resetAt: null, checkedAt: Date.now() });
      }, timeoutMs);
    });

    const runProbe = async () => {
      const workerId = workerIdForAccount(accountId);
      client = await createClient(workerId, { signal: controller.signal });
      if (timedOut || controller.signal.aborted) {
        return { status: "unknown", reason: "timeout", resetAt: null, checkedAt: Date.now() };
      }

      // Observe ACP updates. `/usage` remains opt-in and is guarded by the
      // explicitly advertised command list to prevent accidental token burn.
      let usageText = "";
      let availableCommands = null;
      if (typeof client.onUpdate === "function") {
        try {
          client.onUpdate((params) => {
            const u = params?.update || params;
            if (!u || typeof u !== "object") return;
            const kind = u.sessionUpdate || u.type;
            if (kind === "available_commands_update") {
              if (Array.isArray(u.availableCommands)) {
                availableCommands = u.availableCommands
                  .map((c) => (typeof c === "string" ? c : c?.name || ""))
                  .map((c) => String(c).trim().replace(/^\/+/, "").toLowerCase())
                  .filter(Boolean);
              }
            } else if (kind === "agent_message_chunk") {
              const chunkText = typeof u.content?.text === "string"
                ? u.content.text
                : typeof u.text === "string"
                  ? u.text
                  : "";
              if (chunkText) {
                usageText += chunkText;
              }
            }
          });
        } catch {}
      }

      const session = await openAcpSession(client, { signal: controller.signal });
      const planType = session?._meta?.antigravity?.tier?.name || null;
      const existingLimits = getAntigravityAcpBucketLimits(accountId);
      for (const [bucket, resetAt] of Object.entries(existingLimits)) {
        if (resetAt <= Date.now()) releaseAntigravityAcpAccountLimit(accountId, bucket);
      }
      if (timedOut || controller.signal.aborted) {
        return { status: "unknown", reason: "timeout", resetAt: null, checkedAt: Date.now() };
      }

      const sessionText = typeof session?.message === "string" ? session.message : "";
      const parsedSession = parseAntigravityQuotaMessage(sessionText);
      const perModelThinking = parsedSession
        ? null
        : await probeSessionPerModelThinking(client, session, { signal: controller.signal });
      if (timedOut || controller.signal.aborted) {
        return { status: "unknown", reason: "timeout", resetAt: null, checkedAt: Date.now() };
      }

      // Always record catalog on fresh session
      recordAntigravityAcpAccountCatalog(accountId, session, {
        source: mode === "models" ? "refresh" : "quota",
        perModelThinking,
      });

      if (parsedSession) {
        markAntigravityAcpAccountLimited(accountId, parsedSession.resetAt, null);
        const result = { status: "limited", resetAt: parsedSession.resetAt, planType, buckets: {}, checkedAt: Date.now() };
        quotaCache.set(accountId, result);
        return result;
      }

      // A fresh ACP session provides metadata without invoking a token-consuming prompt.
      if (mode === "models") {
        const result = { status: "ready", resetAt: null, planType, windows: [], buckets: {}, checkedAt: Date.now() };
        quotaCache.set(accountId, result);
        return result;
      }

      if (allowUsageCommand && Array.isArray(availableCommands) && availableCommands.includes("usage")) {
        const promptResp = await client.prompt({
          sessionId: session.sessionId,
          prompt: [{ type: "text", text: "/usage" }],
        });
        const directText = [promptResp?.message, promptResp?.text]
          .map((value) => typeof value === "string" ? value : typeof value?.text === "string" ? value.text : "")
          .filter(Boolean)
          .join("\n");
        if (directText) usageText += (usageText ? "\n" : "") + directText;
      }

      // Some ACP servers do not advertise `/usage`, although the official
      // standalone CLI supports it. Use the isolated account worker as a
      // fallback, and allow tests/callers to inject the runner.
      if (allowUsageCommand && typeof runCliUsage === "function") {
        const parsedUsage = parseAntigravityAcpUsageReply(usageText);
        if (parsedUsage.windows.length === 0) {
          try {
            const cliText = await runCliUsage(accountId, { signal: controller.signal, timeoutMs });
            if (cliText) usageText += (usageText ? "\n" : "") + cliText;
          } catch (err) {
            if (timedOut || controller.signal.aborted) throw err;
          }
        }
      }

      // Parse usage output if present
      if (usageText) {
        const { windows, groupModels } = parseAntigravityAcpUsageReply(usageText);
        if (windows.length > 0) {
          // Re-record catalog with groupMap to refine model bucket classification
          recordAntigravityAcpAccountCatalog(accountId, session, {
            source: "quota",
            groupMap: groupModels,
            perModelThinking,
          });

          const quotas = {};
          const buckets = {};
          let earliestResetAt = null;

          for (const [idx, w] of windows.entries()) {
            const key = `window_${idx}_${w.group}_${w.bucket}`.toLowerCase().replace(/[^a-z0-9_]/g, "_");
            quotas[key] = {
              displayName: w.label,
              used: Math.round(w.usedPercent),
              total: 100,
              remaining: Math.round(w.remainingPercent),
              remainingPercentage: w.remainingPercent,
              usedLabel: `${Math.round(w.usedPercent)}% used`,
              resetAt: w.resetsAt || null,
            };

            const bucketKey = w.groupKey || null;
            if (bucketKey) {
              const entry = buckets[bucketKey] || { remainingPercent: 100, resetAt: null, status: "ready" };
              entry.remainingPercent = Math.min(entry.remainingPercent, w.remainingPercent);
              if (w.remainingPercent <= 0) entry.status = "limited";
              if (w.resetsAt && (!entry.resetAt || Date.parse(w.resetsAt) < Date.parse(entry.resetAt))) entry.resetAt = w.resetsAt;
              buckets[bucketKey] = entry;
            }
            if (w.resetsAt) {
              const resetMs = Date.parse(w.resetsAt);
              if (!Number.isNaN(resetMs)) {
                if (earliestResetAt === null || resetMs < earliestResetAt) {
                  earliestResetAt = resetMs;
                }
              }
            }
          }

          for (const [key, info] of Object.entries(buckets)) {
            info.remainingPercent = Math.max(0, Math.min(100, info.remainingPercent));
            if (info.status === "limited") markAntigravityAcpAccountLimited(accountId, info.resetAt ? Date.parse(info.resetAt) : null, key);
          }
          const status = Object.keys(buckets).length > 0 && Object.values(buckets).every((b) => b.status === "limited") ? "limited" : "ready";
          const resetAt = earliestResetAt;
          const result = { status, resetAt, planType, windows, groupModels: groupModels || {}, quotas, buckets, checkedAt: Date.now() };
          quotaCache.set(accountId, result);
          saveAntigravityAcpProfileQuota(accountId, result);
          return result;
        }
      }

      const result = { status: "ready", resetAt: null, planType, windows: [], buckets: {}, checkedAt: Date.now() };
      quotaCache.set(accountId, result);
      return result;
    };

    try {
      return await Promise.race([runProbe(), timeoutPromise]);
    } catch (err) {
      if (timedOut || controller.signal.aborted) {
        return { status: "unknown", reason: "timeout", resetAt: null, checkedAt: Date.now() };
      }
      if (isQuotaLimitError(err)) {
        const parsed = parseAntigravityQuotaMessage(String(err?.message || ""));
        const resetAt = parsed?.resetAt ?? null;
        markAntigravityAcpAccountLimited(accountId, resetAt);
        const result = { status: "limited", resetAt, checkedAt: Date.now() };
        quotaCache.set(accountId, result);
        return result;
      }
      return { status: "unknown", resetAt: null, checkedAt: Date.now() };
    } finally {
      if (timer) clearTimeout(timer);
      if (client && typeof client.close === "function") {
        try { await client.close(); } catch {}
      }
      inFlightProbes.delete(flightKey);
    }
  })();

  inFlightProbes.set(flightKey, probePromise);
  return probePromise;
}
