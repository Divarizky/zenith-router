export const LEVEL_ORDER = Object.freeze(["minimal", "low", "medium", "high", "xhigh", "max"]);

/**
 * Parses suffix from model ID.
 * Matches: /^(.+)-(minimal|low|medium|high|xhigh|max)(-thinking)?$/i
 * Returns { base, level } or null.
 */
export function parseThinkingSuffix(id) {
  if (typeof id !== "string") return null;
  const match = id.match(/^(.+)-(minimal|low|medium|high|xhigh|max)(-thinking)?$/i);
  if (!match) return null;
  return {
    base: match[1],
    level: match[2].toLowerCase(),
  };
}

/**
 * Normalizes reasoning effort string.
 * Accepts: "minimal", "low", "medium", "high", "xhigh", "max" (case-insensitive).
 * "none" or null/undefined -> null.
 * Unrecognized string / invalid type -> undefined.
 */
export function normalizeEffort(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const v = value.trim().toLowerCase();
  if (v === "none") return null;
  if (LEVEL_ORDER.includes(v)) return v;
  return undefined;
}

/**
 * Clamps requested thinking level down to the highest supported level <= requested.
 * Never silently promotes up.
 * If no supported level <= requested, falls back to defaultLevel if valid, else null.
 */
export function clampThinkingLevel(requested, supported, defaultLevel = null) {
  if (!requested || !Array.isArray(supported) || supported.length === 0) return null;
  const req = normalizeEffort(requested);
  if (!req) return null;
  const reqIdx = LEVEL_ORDER.indexOf(req);
  if (reqIdx === -1) return null;

  const validSupported = supported
    .map((l) => (typeof l === "string" ? l.trim().toLowerCase() : ""))
    .filter((l) => LEVEL_ORDER.includes(l));

  if (validSupported.includes(req)) return req;

  const lowerOrEqual = validSupported.filter((l) => LEVEL_ORDER.indexOf(l) <= reqIdx);
  if (lowerOrEqual.length > 0) {
    lowerOrEqual.sort((a, b) => LEVEL_ORDER.indexOf(b) - LEVEL_ORDER.indexOf(a));
    return lowerOrEqual[0];
  }

  if (defaultLevel) {
    const def = normalizeEffort(defaultLevel);
    if (def && validSupported.includes(def)) return def;
  }

  return null;
}

/**
 * Deduplicates and sorts thinking levels according to LEVEL_ORDER.
 */
export function sortLevels(levels) {
  if (!levels || (!Array.isArray(levels) && typeof levels[Symbol.iterator] !== "function")) return [];
  const set = new Set();
  for (const item of levels) {
    if (typeof item === "string") {
      const norm = item.trim().toLowerCase();
      if (LEVEL_ORDER.includes(norm)) set.add(norm);
    }
  }
  return [...set].sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b));
}
