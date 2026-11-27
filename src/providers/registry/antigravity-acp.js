import "../../executors/antigravityAcp.js";

export default {
  id: "antigravity-acp",
  name: "Antigravity ACP",
  alias: ["agy-acp"],
  category: "free",
  format: "openai",
  noAuth: true,
  concurrency: 1,
  serialTurns: true,
  accountSource: "acp",
  queueTimeoutMs: 120000,
  supportsTools: false,
  transport: {
    format: "openai",
    baseUrl: "http://127.0.0.1/antigravity-acp",
  },
  // Models come only from per-account ACP discovery (see getProviderModels); none are invented here.
  models: [],
};
