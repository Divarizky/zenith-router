export default {
  id: "ovhcloud",
  name: "OVHcloud AI Endpoints",
  alias: ["ovh", "ovhcloud"],
  category: "free",
  keyUrl: "https://endpoints.ai.cloud.ovh.net",
  noAuth: true,
  supportsTools: true,
  // Anonymous tier answers /chat/completions without API key (2 req/min per IP).
  // An optional OVHcloud key raises the limit to 400 req/min.
  // Free access is account-level credit, not a per-model free tier, so the
  // sync stores the whole official chat catalog instead of filtering "free"
  // models. Nothing is hardcoded: the list is empty until the first sync.
  syncAllModels: true,
  freeModelSync: "replace",
  // Anonymous tier is capped at 2 req/min per IP, so a virtual (no-auth)
  // connection must keep a cool-off between dispatches instead of bursting
  // into consecutive 429s.
  concurrency: 1,
  throttleMs: 31_000,
  format: "openai",
  transport: {
    baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
    format: "openai",
  },
  models: [],
};
