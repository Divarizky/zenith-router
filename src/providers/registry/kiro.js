import "../../executors/kiro.js";
import { buildKiroIdentityHeaders } from "../../services/kiroIdentity.js";

export default {
  id: "kiro",
  name: "Kiro AI",
  alias: ["kr", "kiro"],
  category: "free",
  format: "kiro",
  catalogRefresh: true,
  transport: {
    baseUrl: "https://q.us-east-1.amazonaws.com/generateAssistantResponse",
    baseUrls: [
      "https://q.us-east-1.amazonaws.com/generateAssistantResponse",
      "https://codewhisperer.us-east-1.amazonaws.com/generateAssistantResponse",
      "https://runtime.us-east-1.kiro.dev/generateAssistantResponse",
    ],
    format: "kiro",
    get headers() {
      return {
        "Content-Type": "application/json",
        Accept: "application/vnd.amazon.eventstream",
        ...buildKiroIdentityHeaders({ kind: "transport" }),
      };
    },
    tokenUrl: "https://prod.us-east-1.auth.desktop.kiro.dev/refreshToken",
  },
  models: [
    { id: "auto", name: "Auto" },
    { id: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
    { id: "claude-haiku-4.5", name: "Claude Haiku 4.5" },
    { id: "claude-opus-4.5", name: "Claude Opus 4.5" },
    { id: "deepseek-3.2", name: "DeepSeek 3.2" },
    { id: "minimax-m2.5", name: "MiniMax M2.5" },
    { id: "minimax-m2.1", name: "MiniMax M2.1" },
    { id: "glm-5", name: "GLM 5" },
    { id: "qwen3-coder-next", name: "Qwen3 Coder Next" },
  ],
  oauth: {
    ssoOidcEndpoint: "https://oidc.us-east-1.amazonaws.com",
    tokenUrl: "https://oidc.us-east-1.amazonaws.com/token",
    deviceAuthUrl: "https://oidc.us-east-1.amazonaws.com/device_authorization",
  },
};
