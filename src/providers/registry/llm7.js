export default {
  id: "llm7",
  name: "LLM7 Free Tier",
  alias: ["llm7", "l7", "llm7-free"],
  category: "free",
  noAuth: true,
  supportsTools: true,
  // Replaced, not merged: every listed id comes from the live free list, so a
  // hardcoded id can no longer be retired upstream without disappearing here.
  // The importer already emits the `default` and `fast` chat aliases (ids the
  // /v1/models list never carries) in its parsed list, so no static fallback is
  // needed.
  freeModelSync: "replace",
  format: "openai",
  transport: {
    baseUrl: "https://api.llm7.io/v1/chat/completions",
    modelsUrl: "https://api.llm7.io/v1/models",
    format: "openai",
  },
  models: [],
};
