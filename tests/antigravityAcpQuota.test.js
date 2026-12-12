import test from "node:test";
import assert from "node:assert/strict";
import {
  inspectAntigravityAcpAccountQuota,
  getAntigravityAcpCachedQuota,
  clearAntigravityAcpQuotaCacheForTests,
  parseAntigravityQuotaMessage,
  parseAntigravityAcpUsageReply,
  parseResetTimestamp,
} from "../src/services/antigravityAcp/quota.js";
import {
  getAntigravityAcpAccountLimitedUntil,
  getAntigravityAcpProfileStatus,
} from "../src/services/antigravityAcp/profiles.js";

test.beforeEach(() => {
  clearAntigravityAcpQuotaCacheForTests();
});

test("a. single-flight coalescing: two concurrent calls for same account run only 1 client probe", async () => {
  let createCalls = 0;
  let closeCalls = 0;
  let resolveInit;
  const initGate = new Promise((resolve) => { resolveInit = resolve; });

  const createClient = async () => {
    createCalls += 1;
    return {
      cwd: "/tmp",
      initialize: async () => { await initGate; return { protocolVersion: 1 }; },
      newSession: async () => ({ sessionId: "s1" }),
      close: async () => { closeCalls += 1; },
    };
  };

  const p1 = inspectAntigravityAcpAccountQuota("acc1", { createClient });
  const p2 = inspectAntigravityAcpAccountQuota("acc1", { createClient });

  resolveInit();
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(createCalls, 1);
  assert.equal(closeCalls, 1);
  assert.equal(r1.status, "ready");
  assert.equal(r2.status, "ready");
  assert.equal(r1.checkedAt, r2.checkedAt);
});

test("b. TTL cache: second call within TTL does not invoke a new client worker", async () => {
  let createCalls = 0;
  const createClient = async () => {
    createCalls += 1;
    return {
      cwd: "/tmp",
      initialize: async () => ({ protocolVersion: 1 }),
      newSession: async () => ({ sessionId: "s1" }),
      close: async () => {},
    };
  };

  const first = await inspectAntigravityAcpAccountQuota("acc2", { createClient, ttlMs: 300_000 });
  const second = await inspectAntigravityAcpAccountQuota("acc2", { createClient, ttlMs: 300_000 });

  assert.equal(createCalls, 1);
  assert.equal(first.status, "ready");
  assert.equal(second.checkedAt, first.checkedAt);
  assert.ok(getAntigravityAcpCachedQuota("acc2"));
});

test("c. timeout handling: slow client is aborted and returns unknown without blocking", async () => {
  let aborted = false;
  let closeCalls = 0;

  const createClient = async (_workerId, { signal }) => {
    signal.addEventListener("abort", () => { aborted = true; }, { once: true });
    return {
      cwd: "/tmp",
      initialize: () => new Promise(() => {}), // hangs forever
      newSession: async () => ({ sessionId: "s1" }),
      close: async () => { closeCalls += 1; },
    };
  };

  const result = await inspectAntigravityAcpAccountQuota("acc3", { createClient, timeoutMs: 40 });

  assert.equal(aborted, true);
  assert.equal(closeCalls, 1);
  assert.equal(result.status, "unknown");
  assert.equal(result.reason, "timeout");
  assert.equal(result.resetAt, null);
});

test("d. active limit detection: probe detecting limit sets account limited in profiles.js with resetAt", async () => {
  const expectedResetAt = Date.UTC(2026, 10, 28, 14, 0, 0);
  const limitMsg = "Usage Limit Reached. You have reached your current quota for this period. It will reset on Nov 28, 2026 14:00 UTC.";

  const createClient = async () => ({
    cwd: "/tmp",
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => {
      throw Object.assign(new Error(limitMsg), { code: -32000 });
    },
    close: async () => {},
  });

  const result = await inspectAntigravityAcpAccountQuota("acc4", { createClient });

  assert.equal(result.status, "limited");
  assert.equal(result.resetAt, expectedResetAt);
  assert.equal(getAntigravityAcpCachedQuota("acc4")?.resetAt, expectedResetAt);
});

test("e. passive quota parser: parses relative and absolute reset strings", () => {
  const nowMs = Date.UTC(2026, 10, 27, 10, 0, 0);

  const rel = parseAntigravityQuotaMessage(
    "Usage Limit Reached. You have reached your current quota for this period. It will reset in 2 hours and 30 minutes.",
    nowMs,
  );
  assert.deepEqual(rel, { resetAt: nowMs + 2 * 3_600_000 + 30 * 60_000 });

  const abs = parseAntigravityQuotaMessage(
    "Usage Limit Reached. You have reached your current quota for this period. It will reset on Nov 28, 2026 14:00 UTC.",
    nowMs,
  );
  assert.deepEqual(abs, { resetAt: Date.UTC(2026, 10, 28, 14, 0, 0) });

  assert.equal(parseAntigravityQuotaMessage("unrelated message", nowMs), null);
});

test("f. parseAntigravityAcpUsageReply: parses nested markdown list from real agy_acp_server output", () => {
  const usageOutput = `
### Current Plan
Free Tier (Antigravity Developer)

### Quota Limits
- **Gemini Models**
  *(Models within this group: gemini-2.5-pro, gemini-2.5-flash)*
  - **Five Hour Limit Remaining:** 100% remaining (resets Nov 27, 2026, 09:12 UTC)
  - **Weekly Limit Remaining:** 95% remaining (resets Dec 04, 2026, 04:12 UTC)

- **Claude and GPT models**
  *(Models within this group: claude-3-7-sonnet, gpt-4o)*
  - **Five Hour Limit Remaining:** 45% remaining (resets Nov 27, 2026, 11:30 UTC)
  - **Weekly Limit Remaining:** 80% remaining (resets Dec 04, 2026, 04:12 UTC)

### Other Information
All limits are reset automatically.
`;

  const { windows, groupModels, notes } = parseAntigravityAcpUsageReply(usageOutput);

  assert.equal(notes, null);
  assert.equal(windows.length, 4);
  assert.deepEqual(groupModels, {
    gemini: ["gemini-2.5-pro", "gemini-2.5-flash"],
    claude_gpt: ["claude-3-7-sonnet", "gpt-4o"],
  });

  assert.deepEqual(windows[0], {
    label: "Gemini Models · Five Hour Limit",
    group: "Gemini Models",
    groupKey: "gemini",
    bucket: "Five Hour Limit",
    remainingPercent: 100,
    usedPercent: 0,
    resetsAt: "2026-11-27T09:12:00.000Z",
  });

  assert.deepEqual(windows[1], {
    label: "Gemini Models · Weekly Limit",
    group: "Gemini Models",
    groupKey: "gemini",
    bucket: "Weekly Limit",
    remainingPercent: 95,
    usedPercent: 5,
    resetsAt: "2026-12-04T04:12:00.000Z",
  });

  assert.deepEqual(windows[2], {
    label: "Claude and GPT models · Five Hour Limit",
    group: "Claude and GPT models",
    groupKey: "claude_gpt",
    bucket: "Five Hour Limit",
    remainingPercent: 45,
    usedPercent: 55,
    resetsAt: "2026-11-27T11:30:00.000Z",
  });

  assert.deepEqual(windows[3], {
    label: "Claude and GPT models · Weekly Limit",
    group: "Claude and GPT models",
    groupKey: "claude_gpt",
    bucket: "Weekly Limit",
    remainingPercent: 80,
    usedPercent: 20,
    resetsAt: "2026-12-04T04:12:00.000Z",
  });
});

test("f2. parseAntigravityAcpUsageReply parses standalone agy table and WIB/epoch reset values", () => {
  const { windows } = parseAntigravityAcpUsageReply(`Quota:
Gemini Models          Weekly Limit Remaining     94%   2026-12-08 14:59 WIB
Gemini Models          Five Hour Limit Remaining  94%   2026-12-03 15:05 WIB
Claude and GPT models  Weekly Limit Remaining     18%   2026-12-07 12:02 WIB
Claude and GPT models  Five Hour Limit Remaining  100%  1970-01-01 07:00 WIB`);
  assert.equal(windows.length, 4);
  assert.deepEqual(windows.map(({ group, groupKey, bucket, remainingPercent, usedPercent }) => ({ group, groupKey, bucket, remainingPercent, usedPercent })), [
    { group: "Gemini Models", groupKey: "gemini", bucket: "weekly", remainingPercent: 94, usedPercent: 6 },
    { group: "Gemini Models", groupKey: "gemini", bucket: "5h", remainingPercent: 94, usedPercent: 6 },
    { group: "Claude and GPT models", groupKey: "claude_gpt", bucket: "weekly", remainingPercent: 18, usedPercent: 82 },
    { group: "Claude and GPT models", groupKey: "claude_gpt", bucket: "5h", remainingPercent: 100, usedPercent: 0 },
  ]);
  assert.equal(windows[0].resetsAt, "2026-12-08T07:59:00.000Z");
  assert.equal(windows[3].resetsAt, null);
  assert.equal(parseResetTimestamp("1970-01-01 07:00 WIB"), null);

  const withoutReset = parseAntigravityAcpUsageReply(`Quota:
Gemini Models          Weekly Limit Remaining     51%   2026-12-14 20:02 WIB
Claude and GPT models  Weekly Limit Remaining     100%  
Claude and GPT models  Five Hour Limit Remaining  100%  `);
  assert.equal(withoutReset.windows.length, 3);
  assert.deepEqual(withoutReset.windows[1], {
    label: "Claude and GPT models · Weekly",
    group: "Claude and GPT models",
    groupKey: "claude_gpt",
    bucket: "weekly",
    remainingPercent: 100,
    usedPercent: 0,
    resetsAt: null,
  });
  assert.equal(withoutReset.windows[2].groupKey, "claude_gpt");
  assert.equal(withoutReset.windows[2].bucket, "5h");
  assert.equal(withoutReset.windows[2].resetsAt, null);
});

test("f3. standalone agy usage fallback runs when ACP does not advertise usage", async () => {
  let updateListener = null;
  let fallbackArgs = null;
  const createClient = async () => ({
    onUpdate: (listener) => { updateListener = listener; },
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => {
      updateListener?.({ type: "available_commands_update", availableCommands: ["help"] });
      return { sessionId: "s-fallback" };
    },
    close: async () => {},
  });
  const result = await inspectAntigravityAcpAccountQuota("acc-fallback", {
    createClient,
    allowUsageCommand: true,
    force: true,
    runCliUsage: async (accountId, options) => {
      fallbackArgs = { accountId, options };
      return "Quota:\nGemini Models Weekly Limit Remaining 77% 2026-12-08 14:59 WIB";
    },
  });
  assert.equal(fallbackArgs.accountId, "acc-fallback");
  assert.equal(fallbackArgs.options.signal.aborted, false);
  assert.equal(result.windows.length, 1);
  assert.equal(result.windows[0].remainingPercent, 77);
  assert.equal(result.quotas.window_0_gemini_models_weekly.remaining, 77);
});

test("g. inspectAntigravityAcpAccountQuota reads tier without sending token-burning prompt", async () => {
  let promptCalls = [];
  let updateListener = null;

  const usageOutput = `
### Quota Limits
- **Gemini Models**
  - **Five Hour Limit Remaining:** 85% remaining (resets Nov 27, 2026, 12:00 UTC)
  - **Weekly Limit Remaining:** 90% remaining (resets Dec 04, 2026, 04:00 UTC)
`;

  const createClient = async () => ({
    cwd: "/tmp",
    onUpdate: (listener) => {
      updateListener = listener;
    },
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => {
      // simulate available_commands_update
      if (updateListener) {
        updateListener({
          type: "available_commands_update",
          availableCommands: ["usage", "help"],
        });
      }
      return {
        sessionId: "session-usage-1",
        _meta: { antigravity: { tier: { name: "Pro Tier" } } },
      };
    },
    prompt: async (args) => {
      promptCalls.push(args);
      // simulate chunk streaming via onUpdate
      if (updateListener) {
        updateListener({
          type: "agent_message_chunk",
          content: { text: usageOutput },
        });
      }
      return { ok: true };
    },
    close: async () => {},
  });

  const res = await inspectAntigravityAcpAccountQuota("acc-usage", { createClient });

  assert.equal(promptCalls.length, 0);
  assert.equal(res.status, "ready");
  assert.equal(res.planType, "Pro Tier");
  assert.deepEqual(res.windows, []);
  assert.ok(res.checkedAt);
});

test("h. inspectAntigravityAcpAccountQuota prompts only when usage is explicitly allowed and advertised", async () => {
  let promptCalls = [];
  let updateListener = null;
  const usageOutput = `### Quota Limits\n- **Gemini Models**\n  - **Five Hour Limit Remaining:** 73% remaining (resets Nov 27, 2026, 14:00 UTC)`;
  const createClient = async () => ({
    cwd: "/tmp",
    onUpdate: (listener) => { updateListener = listener; },
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => {
      updateListener?.({ type: "available_commands_update", availableCommands: ["/USAGE", "help"] });
      return { sessionId: "s-allowed" };
    },
    prompt: async (args) => {
      promptCalls.push(args);
      return { text: usageOutput };
    },
    close: async () => {},
  });

  const res = await inspectAntigravityAcpAccountQuota("acc-allowed", { createClient, allowUsageCommand: true, force: true });
  assert.equal(promptCalls.length, 1);
  assert.equal(promptCalls[0].prompt[0].text, "/usage");
  assert.equal(res.windows.length, 1);
  assert.equal(res.windows[0].remainingPercent, 73);
  assert.equal(res.quotas["window_0_gemini_models_five_hour_limit"].remainingPercentage, 73);
});

test("h2. inspectAntigravityAcpAccountQuota never prompts for quota windows", async () => {
  let updateListener = null;

  const usageOutput = `
### Quota Limits
- **Gemini Models**
  - **Five Hour Limit Remaining:** 0% remaining (resets Nov 27, 2026, 14:00 UTC)
`;

  const createClient = async () => ({
    cwd: "/tmp",
    onUpdate: (listener) => {
      updateListener = listener;
    },
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => ({ sessionId: "s-zero" }),
    prompt: async () => {
      if (updateListener) {
        updateListener({
          type: "agent_message_chunk",
          content: { text: usageOutput },
        });
      }
      return { ok: true };
    },
    close: async () => {},
  });

  const res = await inspectAntigravityAcpAccountQuota("acc-zero", { createClient, allowUsageCommand: true });

  assert.equal(res.status, "ready");
  assert.equal(res.resetAt, null);
  assert.equal(getAntigravityAcpCachedQuota("acc-zero")?.status, "ready");
});

test("h3. advertised commands without usage fail closed", async () => {
  let promptCalls = 0;
  let updateListener = null;
  const createClient = async () => ({
    cwd: "/tmp",
    onUpdate: (listener) => { updateListener = listener; },
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => {
      updateListener?.({ type: "available_commands_update", availableCommands: ["help", "/status"] });
      return { sessionId: "s-no-usage" };
    },
    prompt: async () => { promptCalls++; return {}; },
    close: async () => {},
  });
  const res = await inspectAntigravityAcpAccountQuota("acc-no-usage", { createClient, allowUsageCommand: true, force: true });
  assert.equal(promptCalls, 0);
  assert.deepEqual(res.windows, []);
});

test("i. inspectAntigravityAcpAccountQuota does not prompt in ACP v1", async () => {
  let promptCalls = [];
  let updateListener = null;

  const usageOutput = `
### Quota Limits
- **Gemini Models**
  - **Five Hour Limit Remaining:** 90% remaining (resets Nov 27, 2026, 15:00 UTC)
`;

  const createClient = async () => ({
    cwd: "/tmp",
    onUpdate: (listener) => {
      updateListener = listener;
    },
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => {
      // simulate ACP v1 available_commands_update shape
      if (updateListener) {
        updateListener({
          sessionId: "session-acp-v1",
          update: {
            sessionUpdate: "available_commands_update",
            availableCommands: [{ name: "usage" }, { name: "help" }],
          },
        });
      }
      return {
        sessionId: "session-acp-v1",
        _meta: { antigravity: { tier: { name: "ACP v1 Tier" } } },
      };
    },
    prompt: async (args) => {
      promptCalls.push(args);
      // simulate ACP v1 agent_message_chunk shape
      if (updateListener) {
        updateListener({
          sessionId: "session-acp-v1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: usageOutput },
          },
        });
      }
      return { ok: true };
    },
    close: async () => {},
  });

  const res = await inspectAntigravityAcpAccountQuota("acc-acp-v1", { createClient });

  assert.equal(promptCalls.length, 0);
  assert.equal(res.status, "ready");
  assert.equal(res.planType, "ACP v1 Tier");
  assert.deepEqual(res.windows, []);
});

test("j. probe records catalog from session", async () => {
  const { getAntigravityAcpAccountCatalog, resetAntigravityAcpCatalogForTests } = await import("../src/services/antigravityAcp/catalog.js");
  const { registerPendingAntigravityAcpAccount, unregisterPendingAntigravityAcpAccount } = await import("../src/services/antigravityAcp/workers.js");
  resetAntigravityAcpCatalogForTests();

  const accId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  registerPendingAntigravityAcpAccount(accId);

  const createClient = async () => ({
    cwd: "/tmp",
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => ({
      sessionId: "s-cat-1",
      configOptions: [
        {
          id: "model",
          category: "model",
          type: "select",
          options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }],
        },
      ],
    }),
    close: async () => {},
  });

  await inspectAntigravityAcpAccountQuota(accId, { createClient, force: true });
  const cat = getAntigravityAcpAccountCatalog(accId);
  assert.ok(cat);
  assert.equal(cat.models.length, 1);
  assert.equal(cat.models[0].id, "gemini-4-hydrogen");
  unregisterPendingAntigravityAcpAccount(accId);
});

test("k. mode: 'models' skips /usage prompt and records catalog", async () => {
  const { getAntigravityAcpAccountCatalog, resetAntigravityAcpCatalogForTests } = await import("../src/services/antigravityAcp/catalog.js");
  const { registerPendingAntigravityAcpAccount, unregisterPendingAntigravityAcpAccount } = await import("../src/services/antigravityAcp/workers.js");
  resetAntigravityAcpCatalogForTests();

  const accId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  registerPendingAntigravityAcpAccount(accId);

  let promptCalled = false;
  const createClient = async () => ({
    cwd: "/tmp",
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => ({
      sessionId: "s-cat-2",
      configOptions: [
        {
          id: "model",
          category: "model",
          type: "select",
          options: [{ value: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
        },
      ],
    }),
    prompt: async () => {
      promptCalled = true;
      return { ok: true };
    },
    close: async () => {},
  });

  const res = await inspectAntigravityAcpAccountQuota(accId, {
    createClient,
    mode: "models",
    force: true,
  });

  assert.equal(promptCalled, false);
  assert.equal(res.status, "ready");
  const cat = getAntigravityAcpAccountCatalog(accId);
  assert.ok(cat);
  assert.equal(cat.syncSource, "refresh");
  assert.equal(cat.models[0].id, "claude-sonnet-4-6");
  unregisterPendingAntigravityAcpAccount(accId);
});

test("l. per-model setConfigOption probe records exact thinkingLevels per model, restores currentModelId, and tolerates single-model errors", async () => {
  const { getAntigravityAcpAccountCatalog, resetAntigravityAcpCatalogForTests } = await import("../src/services/antigravityAcp/catalog.js");
  const { registerPendingAntigravityAcpAccount, unregisterPendingAntigravityAcpAccount } = await import("../src/services/antigravityAcp/workers.js");
  resetAntigravityAcpCatalogForTests();

  const accId = "cccccccccccccccccccccccccccccccc";
  registerPendingAntigravityAcpAccount(accId);

  const setCalls = [];
  const createClient = async () => ({
    cwd: "/tmp",
    initialize: async () => ({ protocolVersion: 1 }),
    newSession: async () => ({
      sessionId: "s-probe-all",
      currentModelId: "gemini-4-neon",
      configOptions: [
        {
          id: "model",
          category: "model",
          type: "select",
          currentValue: "gemini-4-neon",
          options: [
            { value: "gemini-4-neon", name: "Gemini 4 Neon" },
            { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
            { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
            { value: "gpt-oss-120b-medium", name: "GPT OSS 120B Medium" },
            { value: "broken-model", name: "Broken Model" },
          ],
        },
        {
          id: "thought_level",
          category: "thought_level",
          type: "select",
          currentValue: "high",
          options: [{ value: "minimal" }, { value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }],
        },
      ],
    }),
    setConfigOption: async (params) => {
      setCalls.push(params);
      if (params.value === "broken-model") {
        throw Object.assign(new Error("Invalid params"), { code: -32602 });
      }
      if (params.value === "gemini-4-neon") {
        return {
          configOptions: [
            { id: "model", category: "model", currentValue: "gemini-4-neon" },
            {
              id: "thought_level",
              category: "thought_level",
              currentValue: "high",
              options: [{ value: "minimal" }, { value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }],
            },
          ],
        };
      }
      if (params.value === "claude-sonnet-5-5" || params.value === "claude-opus-5-5") {
        return {
          configOptions: [
            { id: "model", category: "model", currentValue: params.value },
            {
              id: "thought_level",
              category: "thought_level",
              currentValue: "medium",
              options: [{ value: "low" }, { value: "medium" }, { value: "high" }],
            },
          ],
        };
      }
      return {
        configOptions: [
          { id: "model", category: "model", currentValue: params.value },
        ],
      };
    },
    close: async () => {},
  });

  const res = await inspectAntigravityAcpAccountQuota(accId, { createClient, mode: "models", force: true });
  assert.equal(res.status, "ready");

  // Restored original currentModelId at the end
  assert.equal(setCalls[setCalls.length - 1].value, "gemini-4-neon");

  const cat = getAntigravityAcpAccountCatalog(accId);
  const byId = Object.fromEntries(cat.models.map((m) => [m.id, m]));
  assert.deepEqual(byId["gemini-4-neon"].thinkingLevels, ["minimal", "low", "medium", "high", "xhigh"]);
  assert.equal(byId["gemini-4-neon"].defaultLevel, "high");
  assert.equal(byId["gemini-4-neon"].levelsSource, "probe");

  assert.deepEqual(byId["claude-sonnet-5-5"].thinkingLevels, ["low", "medium", "high"]);
  assert.equal(byId["claude-sonnet-5-5"].defaultLevel, "medium");
  assert.equal(byId["claude-sonnet-5-5"].levelsSource, "probe");

  assert.deepEqual(byId["claude-opus-5-5"].thinkingLevels, ["low", "medium", "high"]);
  assert.equal(byId["claude-opus-5-5"].levelsSource, "probe");

  assert.deepEqual(byId["gpt-oss-120b-medium"].thinkingLevels, []);
  assert.equal(byId["gpt-oss-120b-medium"].defaultLevel, null);
  assert.equal(byId["gpt-oss-120b-medium"].levelsSource, "probe");

  unregisterPendingAntigravityAcpAccount(accId);
});
