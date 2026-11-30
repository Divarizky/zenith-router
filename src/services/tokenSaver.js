import { condenseMessages, condenseResponsesInput, condenseGeminiContents } from "./rtk.js";
import { injectCaveman } from "./caveman.js";
import { FORMATS, normalizeFormat } from "../translator/formats.js";

/**
 * Token saver: the one place that shapes the text of a request.
 *
 * This module is the only production entry point. `rtk.js` and `caveman.js`
 * are pure translation steps reached from here; their exports exist so their
 * own unit tests can exercise them directly, and must not be called by
 * anything else in src/.
 *
 * The order is fixed and the guarantee is fail-open: a step that throws leaves
 * the request untouched rather than failing it.
 */

/**
 * Apply the token saver pipeline (RTK, then Caveman).
 *
 * RTK runs unless disabled; Caveman changes the agent's own system prompt and
 * therefore only runs when explicitly opted in.
 */
function emptyPipelineStats() {
  return { savedChars: 0, savedTokens: 0, rtkApplied: false, cavemanApplied: false };
}

export function applyTokenSaver(body, format = "openai", options = {}) {
  if (!body || typeof body !== "object") {
    return options.stats ? { body, stats: emptyPipelineStats() } : body;
  }

  // Bypass if explicitly disabled via option or header
  if (options.enabled === false || options.headerDisabled === true) {
    return options.stats ? { body, stats: emptyPipelineStats() } : body;
  }

  try {
    const normalizedFormat = String(format).toLowerCase();
    const knownFormat = [
      FORMATS.OPENAI,
      FORMATS.CLAUDE,
      FORMATS.OPENAI_RESPONSES,
      "responses",
      FORMATS.GEMINI,
      "cloudcode",
      FORMATS.KIRO,
      "codewhisperer",
    ].includes(normalizedFormat);
    const targetFormat = knownFormat ? normalizeFormat(format) : format;
    let optimized = { ...body };
    const stats = { savedChars: 0, savedTokens: 0, rtkApplied: false, cavemanApplied: false };

    // 1. RTK: condense user text in the native target format.
    if (options.rtk !== false) {
      if (Array.isArray(optimized.messages)) {
        const result = condenseMessages(optimized.messages);
        optimized.messages = result.messages;
        stats.savedChars += result.totalSavedChars;
        stats.rtkApplied ||= result.totalSavedChars > 0;
      } else if (targetFormat === "openai-responses" && optimized.input !== undefined) {
        const result = condenseResponsesInput(optimized.input);
        optimized.input = result.input;
        stats.savedChars += result.totalSavedChars;
        stats.rtkApplied ||= result.totalSavedChars > 0;
      } else if (targetFormat === "gemini" && Array.isArray(optimized.contents)) {
        const result = condenseGeminiContents(optimized.contents);
        optimized.contents = result.contents;
        stats.savedChars += result.totalSavedChars;
        stats.rtkApplied ||= result.totalSavedChars > 0;
      }
      stats.savedTokens = Math.ceil(stats.savedChars / 4);
    }

    // 2. Caveman: inject conciseness prompt (opt-in).
    if (options.caveman === true) {
      const before = optimized;
      optimized = injectCaveman(optimized, targetFormat);
      stats.cavemanApplied = optimized !== before;
    }

    if (options.stats) {
      return { body: optimized, stats: { ...stats, savedTokens: Math.ceil(stats.savedChars / 4) } };
    }
    return optimized;
  } catch (err) {
    console.error("[zenith] Token saver pipeline failed, failing open:", err.message);
    return options.stats ? { body, stats: emptyPipelineStats() } : body;
  }
}

/**
 * Token saver options for one request, from global settings and the per-request bypass header
 */
export function tokenSaverOptions(settings, headerValue) {
  const normalizedHeader = String(headerValue).trim().toLowerCase();

  return {
    headerDisabled: ["false", "0", "off", "no"].includes(normalizedHeader),
    rtk: settings?.token_saver_rtk !== "false",
    caveman: settings?.token_saver_caveman === "true",
  };
}
