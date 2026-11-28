import "../../executors/antigravityAcp.js";

export default {
  id: "antigravity",
  name: "Antigravity",
  alias: ["agy", "antigravity-acp", "agy-acp"],
  category: "oauth",
  format: "openai",
  concurrency: 1,
  serialTurns: true,
  accountSource: "acp",
  queueTimeoutMs: 120000,
  supportsTools: false,
  transport: {
    format: "openai",
    baseUrl: "http://127.0.0.1/antigravity",
  },
  // Models come only from per-account ACP discovery (see getProviderModels); none are invented here.
  models: [],
};
