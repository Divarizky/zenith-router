import "../../executors/kilocode.js";

export default {
  id: "kilo-free",
  name: "Kilo Code Free Tier",
  alias: ["kcf", "kilo-free"],
  category: "free",
  noAuth: true,
  supportsTools: true,
  // The gateway's own free list is the whole catalog worth routing, and it turns
  // over (a retired :free id answers 400 model_unavailable), so the live free
  // list replaces the catalog instead of only adding to it. Nothing is
  // hardcoded, so the provider has no models until the first sync.
  freeModelSync: "replace",
  format: "openai",
  transport: {
    baseUrl: "https://api.kilo.ai/api/gateway/chat/completions",
    modelsUrl: "https://api.kilo.ai/api/gateway/models",
    format: "openai",
  },
  models: [],
};
