export const BUCKETS = Object.freeze({
  gemini: "Gemini Models",
  claude_gpt: "Claude & GPT models",
});

/**
 * Normalizes group label into a canonical bucket key:
 * - /claude|gpt/i -> "claude_gpt"
 * - /gemini/i -> "gemini"
 * - others -> slug
 */
export function normalizeGroupKey(label) {
  if (typeof label !== "string") return "unknown";
  const trimmed = label.trim();
  if (/claude|gpt/i.test(trimmed)) return "claude_gpt";
  if (/gemini/i.test(trimmed)) return "gemini";
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || "unknown";
}

/**
 * Parses `*(Models within this group: ...)*` line from /usage output.
 * Returns array of model ID strings, or null if no match.
 */
export function parseGroupModelsNote(line) {
  if (typeof line !== "string") return null;
  const match = line.match(/Models within this group:\s*([^)*]+)/i);
  if (!match) return null;
  const parts = match[1]
    .split(/[,;]/)
    .map((s) => s.replace(/[`'"]/g, "").trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : null;
}

/**
 * Resolves bucket key ("gemini" | "claude_gpt" | custom slug) for a model.
 * Prioritizes groupMap parsed from /usage `Models within this group`,
 * then falls back to model ID regex (/^(claude|gpt)/i -> "claude_gpt", else "gemini").
 */
export function bucketForModel(modelId, groupMap = null) {
  const id = typeof modelId === "string" ? modelId.trim() : "";
  if (groupMap && typeof groupMap === "object") {
    if (typeof groupMap[id] === "string") {
      return normalizeGroupKey(groupMap[id]);
    }
    if (groupMap instanceof Map && typeof groupMap.get(id) === "string") {
      return normalizeGroupKey(groupMap.get(id));
    }
    const entries = groupMap instanceof Map ? groupMap.entries() : Object.entries(groupMap);
    for (const [groupKey, models] of entries) {
      if (Array.isArray(models) && models.some((m) => typeof m === "string" && m.toLowerCase() === id.toLowerCase())) {
        return normalizeGroupKey(groupKey);
      }
    }
  }
  if (/^(?:claude|gpt)/i.test(id)) return "claude_gpt";
  return "gemini";
}
