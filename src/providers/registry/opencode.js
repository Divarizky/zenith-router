import "../../executors/opencode.js";
import {
  OPENCODE_DEFAULT_BASE_URL,
  OPENCODE_LEGACY_BASE_URL,
} from "../../services/opencodeCatalog.js";

export default {
  id: "opencode",
  name: "OpenCode Free",
  alias: ["oc", "opencode"],
  category: "free",
  noAuth: true,
  // Seluruh katalog live OpenCode melayani tool calling; dipakai gate agentic combo.
  supportsTools: true,
  // Free models change often upstream, so nothing is hardcoded: the synced list
  // replaces the catalog wholesale and stays empty until the first sync. The
  // authoritative source is models.opencode.ai/api.json, not the inference
  // gateway's own model list: it marks retired models and prices every entry
  // (services/opencodeCatalog.js).
  freeModelSync: "replace",
  format: "openai",
  transport: {
    // The base the official CLI calls. The legacy `/inference/v1` gateway runs a
    // stricter abuse filter and refuses models this base serves, e.g. the
    // nemotron and space-bunny families.
    baseUrl: `${OPENCODE_DEFAULT_BASE_URL}/chat/completions`,
    // Claude-shaped bodies cannot go to the OpenAI-compatible base.
    messagesUrl: `${OPENCODE_LEGACY_BASE_URL}/messages`,
    responsesUrl: `${OPENCODE_DEFAULT_BASE_URL}/responses`,
    modelsUrl: `${OPENCODE_LEGACY_BASE_URL}/models`,
    format: "openai",
    forceStream: true,
    headers: {
      "x-opencode-client": "cli",
    },
  },
  models: [],
};
