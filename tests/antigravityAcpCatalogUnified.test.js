import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSessionModelCatalog,
  flattenSelectOptions,
  resolveAntigravityAcpModelRequest,
  learnAntigravityAcpModelThinking,
  recordAntigravityAcpAccountCatalog,
  getAntigravityAcpAccountCatalog,
  resetAntigravityAcpCatalogForTests,
} from "../src/services/antigravityAcp/catalog.js";
import {
  parseThinkingSuffix,
  normalizeEffort,
  clampThinkingLevel,
  sortLevels,
} from "../src/services/antigravityAcp/thinking.js";
import { initDb } from "../src/db/index.js";
import { setAntigravityAcpProfiles } from "../src/services/antigravityAcp/profiles.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("thinking helpers", () => {
  // parseThinkingSuffix
  assert.deepEqual(parseThinkingSuffix("gemini-4-hydrogen-high"), { base: "gemini-4-hydrogen", level: "high" });
  assert.deepEqual(parseThinkingSuffix("gemini-3.1-pro-low-thinking"), { base: "gemini-3.1-pro", level: "low" });
  assert.deepEqual(parseThinkingSuffix("gemini-3.1-pro-xhigh"), { base: "gemini-3.1-pro", level: "xhigh" });
  assert.equal(parseThinkingSuffix("gemini-3.1-flash-lite"), null); // "lite" is not in level list
  assert.equal(parseThinkingSuffix("plain-model"), null);

  // normalizeEffort
  assert.equal(normalizeEffort("HIGH"), "high");
  assert.equal(normalizeEffort("minimal"), "minimal");
  assert.equal(normalizeEffort("none"), null);
  assert.equal(normalizeEffort(null), null);
  assert.equal(normalizeEffort(undefined), null);
  assert.equal(normalizeEffort("extreme"), undefined);
  assert.equal(normalizeEffort(123), undefined);

  // sortLevels
  assert.deepEqual(sortLevels(["high", "low", "minimal", "xhigh", "medium"]), [
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
  ]);

  // clampThinkingLevel: clamps down only
  const supported = ["low", "medium", "high"];
  assert.equal(clampThinkingLevel("high", supported), "high");
  assert.equal(clampThinkingLevel("xhigh", supported), "high"); // clamped down to high
  assert.equal(clampThinkingLevel("max", supported), "high"); // clamped down to high
  assert.equal(clampThinkingLevel("medium", supported), "medium");
  assert.equal(clampThinkingLevel("minimal", supported, "medium"), "medium"); // none <= minimal, fallback to default
  assert.equal(clampThinkingLevel("minimal", supported), null); // none <= minimal, no default
});

test("flattenSelectOptions: recursively flattens up to depth 4", () => {
  const nested = [
    { value: "m1", name: "Model 1" },
    {
      group: "Anthropic",
      options: [
        { value: "m2", name: "Model 2" },
        {
          group: "Sonnet Family",
          options: [
            {
              group: "Version 4.6",
              options: [{ value: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
            },
          ],
        },
      ],
    },
  ];

  const flat = flattenSelectOptions(nested);
  const ids = flat.map((o) => o.value);
  assert.ok(ids.includes("m1"));
  assert.ok(ids.includes("m2"));
  assert.ok(ids.includes("claude-sonnet-4-6"));
});

test("normalizeSessionModelCatalog: base in select + variant in availableModels -> unified base entry", () => {
  const session = {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }],
      },
      {
        id: "thinking_level",
        category: "thought_level",
        type: "select",
        currentValue: "medium",
        options: [{ value: "low" }, { value: "medium" }, { value: "high" }],
      },
    ],
    models: {
      availableModels: [{ modelId: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)" }],
    },
  };

  const catalog = normalizeSessionModelCatalog(session);
  assert.equal(catalog.version, 2);
  assert.equal(catalog.method, "config_option");
  assert.equal(catalog.configId, "model");
  assert.equal(catalog.thinkingConfigId, "thinking_level");
  assert.equal(catalog.models.length, 1);

  const m = catalog.models[0];
  assert.equal(m.id, "gemini-4-hydrogen");
  assert.equal(m.name, "Gemini 4 Hydrogen");
  assert.equal(m.bucket, "gemini");
  assert.equal(m.selectValue, "gemini-4-hydrogen");
  assert.deepEqual(m.thinkingLevels, ["low", "medium", "high"]);
  assert.equal(m.defaultLevel, "medium");
  assert.deepEqual(m.variants, { high: "gemini-4-hydrogen-high" });
});

test("normalizeSessionModelCatalog: select only contains variants -> synthetic base entry", () => {
  const session = {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        options: [
          { value: "gemini-syn-low", name: "Gemini Syn (Low)" },
          { value: "gemini-syn-high", name: "Gemini Syn (High)" },
        ],
      },
    ],
  };

  const catalog = normalizeSessionModelCatalog(session);
  assert.equal(catalog.models.length, 1);
  const m = catalog.models[0];
  assert.equal(m.id, "gemini-syn");
  assert.equal(m.selectValue, null); // base not directly in select
  assert.deepEqual(m.thinkingLevels, ["low", "high"]);
  assert.deepEqual(m.variants, { low: "gemini-syn-low", high: "gemini-syn-high" });
});

test("normalizeSessionModelCatalog: foo-high without sibling or base in rawIds remains its own base model", () => {
  const session = {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        options: [{ value: "foo-high", name: "Foo High Model" }],
      },
    ],
  };

  const catalog = normalizeSessionModelCatalog(session);
  assert.equal(catalog.models.length, 1);
  const m = catalog.models[0];
  assert.equal(m.id, "foo-high");
  assert.equal(m.selectValue, "foo-high");
  assert.deepEqual(m.thinkingLevels, []);
  assert.equal(m.variants, null);
});

test("resolveAntigravityAcpModelRequest: handles suffix alias, explicit effort priority, clamp down", () => {
  const catalog = {
    version: 2,
    method: "config_option",
    configId: "model",
    models: [
      {
        id: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        selectValue: "gemini-4-hydrogen",
        thinkingLevels: ["low", "medium", "high"],
        defaultLevel: "medium",
        variants: { high: "gemini-4-hydrogen-high" },
      },
      {
        id: "gpt-oss-120b",
        name: "GPT-OSS 120B",
        selectValue: "gpt-oss-120b",
        thinkingLevels: [],
        defaultLevel: null,
        variants: null,
      },
    ],
  };

  // Direct base model without effort -> no level set
  const r1 = resolveAntigravityAcpModelRequest(catalog, "gemini-4-hydrogen");
  assert.equal(r1.entry.id, "gemini-4-hydrogen");
  assert.equal(r1.level, null);
  assert.equal(r1.viaAlias, false);

  // Direct base model with effort -> level set
  const r2 = resolveAntigravityAcpModelRequest(catalog, "gemini-4-hydrogen", "low");
  assert.equal(r2.entry.id, "gemini-4-hydrogen");
  assert.equal(r2.level, "low");
  assert.equal(r2.viaAlias, false);

  // Suffix alias -> resolves base + level from suffix
  const r3 = resolveAntigravityAcpModelRequest(catalog, "gemini-4-hydrogen-high");
  assert.equal(r3.entry.id, "gemini-4-hydrogen");
  assert.equal(r3.level, "high");
  assert.equal(r3.viaAlias, true);

  // Suffix alias with explicit effort -> explicit effort wins!
  const r4 = resolveAntigravityAcpModelRequest(catalog, "gemini-4-hydrogen-high", "low");
  assert.equal(r4.entry.id, "gemini-4-hydrogen");
  assert.equal(r4.level, "low");
  assert.equal(r4.viaAlias, true);

  // Clamp down: requested max clamps to high
  const r5 = resolveAntigravityAcpModelRequest(catalog, "gemini-4-hydrogen", "max");
  assert.equal(r5.entry.id, "gemini-4-hydrogen");
  assert.equal(r5.level, "high");

  // Model without thinking ignores effort
  const r6 = resolveAntigravityAcpModelRequest(catalog, "gpt-oss-120b", "high");
  assert.equal(r6.entry.id, "gpt-oss-120b");
  assert.equal(r6.level, null);

  // Non-existent model -> null
  assert.equal(resolveAntigravityAcpModelRequest(catalog, "non-existent"), null);
});

test("learnAntigravityAcpModelThinking: updates catalog with learned thinking options", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "acp-learn-"));
  const dbPath = path.join(tmpDir, "db.sqlite");
  await initDb(dbPath);
  resetAntigravityAcpCatalogForTests();

  const accountId = "11111111111111111111111111111111";
  await setAntigravityAcpProfiles([{ id: accountId, name: "acc1", enabled: true }]);

  const session = {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        options: [{ value: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
      },
    ],
  };

  recordAntigravityAcpAccountCatalog(accountId, session);
  const catBefore = getAntigravityAcpAccountCatalog(accountId);
  assert.equal(catBefore.models[0].thinkingLevels, null);

  // Simulate set_config_option response with thought_level options
  const learnedOptions = [
    {
      id: "thought_level",
      category: "thought_level",
      currentValue: "medium",
      options: [{ value: "low" }, { value: "medium" }, { value: "high" }],
    },
  ];

  const ok = learnAntigravityAcpModelThinking(accountId, "claude-sonnet-4-6", learnedOptions);
  assert.equal(ok, true);

  const catAfter = getAntigravityAcpAccountCatalog(accountId);
  assert.deepEqual(catAfter.models[0].thinkingLevels, ["low", "medium", "high"]);
  assert.equal(catAfter.models[0].defaultLevel, "medium");
  assert.equal(catAfter.models[0].levelsSource, "learned");

  resetAntigravityAcpCatalogForTests();
  await rm(tmpDir, { recursive: true, force: true });
});

test("v1 to v2 automatic catalog migration on load", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "acp-mig-"));
  const dbPath = path.join(tmpDir, "db.sqlite");
  await initDb(dbPath);
  resetAntigravityAcpCatalogForTests();

  const migId = "22222222222222222222222222222222";
  await setAntigravityAcpProfiles([{ id: migId, name: "mig1", enabled: true }]);

  const { setSetting } = await import("../src/services/settings.js");
  const v1Data = {
    [migId]: {
      method: "config_option",
      configId: "model",
      models: [
        { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        { id: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)" },
      ],
    },
  };
  setSetting("antigravity_acp_model_catalog", JSON.stringify(v1Data));

  const migrated = getAntigravityAcpAccountCatalog(migId);
  assert.equal(migrated.version, 2);
  assert.equal(migrated.models.length, 1);
  assert.equal(migrated.models[0].id, "gemini-4-hydrogen");
  assert.deepEqual(migrated.models[0].thinkingLevels, ["high"]);
  assert.equal(migrated.models[0].bucket, "gemini");

  resetAntigravityAcpCatalogForTests();
  await rm(tmpDir, { recursive: true, force: true });
});

test("getAvailableModels publishes unified models without deprecated suffix aliases", async () => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "acp-avail-"));
  const dbPath = path.join(tmpDir, "db.sqlite");
  const rootDir = path.join(tmpDir, "accounts");
  await mkdir(rootDir, { recursive: true });
  await initDb(dbPath);
  resetAntigravityAcpCatalogForTests();

  const { setAntigravityAcpProvisionRootForTests } = await import("../src/services/antigravityAcp/workers.js");
  setAntigravityAcpProvisionRootForTests(rootDir);

  const { setAntigravityAcpEnabled } = await import("../src/services/antigravityAcp/profiles.js");
  const { getAvailableModels } = await import("../src/providers/index.js");

  const accId = "33333333333333333333333333333333";
  await setAntigravityAcpProfiles([{ id: accId, name: "acc1", enabled: true }]);

  // Mark logged in so account is ready
  const tokenDir = path.join(rootDir, accId, "home", ".gemini", "antigravity-acp");
  await mkdir(tokenDir, { recursive: true });
  await writeFile(path.join(tokenDir, "acp_token.json"), "x");

  setAntigravityAcpEnabled(true);

  const session = {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }],
      },
      {
        id: "thought_level",
        category: "thought_level",
        currentValue: "medium",
        options: [{ value: "low" }, { value: "medium" }, { value: "high" }],
      },
    ],
    models: {
      availableModels: [{ modelId: "gemini-4-hydrogen-high" }],
    },
  };
  recordAntigravityAcpAccountCatalog(accId, session);

  const models = getAvailableModels({ all: true });
  const acpModels = models.filter((m) => m.owned_by === "antigravity" || m.owned_by === "antigravity-acp");

  assert.equal(acpModels.length, 1);
  assert.equal(acpModels[0].id, "agy/gemini-4-hydrogen");
  assert.deepEqual(acpModels[0].thinking_levels, ["low", "medium", "high"]);
  assert.equal(acpModels[0].default_thinking_level, "medium");
  assert.equal(acpModels[0].quota_bucket, "gemini");
  assert.equal(acpModels[0].capabilities?.reasoning, true);

  // Make sure no suffix alias appears
  assert.equal(acpModels.some((m) => m.id.endsWith("-high")), false);

  setAntigravityAcpEnabled(false);
  setAntigravityAcpProvisionRootForTests(null);
  resetAntigravityAcpCatalogForTests();
  await rm(tmpDir, { recursive: true, force: true });
});

test("sessionThoughtLevels do not leak onto other models with variants, and Claude/GPT capabilities are accurate", async () => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "acp-noleak-"));
  const dbPath = path.join(tmpDir, "db.sqlite");
  const rootDir = path.join(tmpDir, "accounts");
  await mkdir(rootDir, { recursive: true });
  await initDb(dbPath);
  resetAntigravityAcpCatalogForTests();

  const { setAntigravityAcpProvisionRootForTests } = await import("../src/services/antigravityAcp/workers.js");
  setAntigravityAcpProvisionRootForTests(rootDir);

  const { setAntigravityAcpEnabled } = await import("../src/services/antigravityAcp/profiles.js");
  const { getAvailableModels } = await import("../src/providers/index.js");
  const { getAntigravityAcpMergedModels } = await import("../src/services/antigravityAcp/catalog.js");

  const accId = "44444444444444444444444444444444";
  await setAntigravityAcpProfiles([{ id: accId, name: "acc1", enabled: true }]);
  const tokenDir = path.join(rootDir, accId, "home", ".gemini", "antigravity-acp");
  await mkdir(tokenDir, { recursive: true });
  await writeFile(path.join(tokenDir, "acp_token.json"), "x");
  setAntigravityAcpEnabled(true);

  const session = {
    currentModelId: "gemini-4-neon",
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        currentValue: "gemini-4-neon",
        options: [
          { value: "gemini-4-neon", name: "Gemini 4 Neon" },
          { value: "gemini-3.1-pro", name: "Gemini 3.1 Pro" },
          { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
          { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
          { value: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 (Thinking)" },
          { value: "claude-opus-4-6-thinking", name: "Claude Opus 4.6 (Thinking)" },
          { value: "gpt-oss-120b-medium", name: "GPT OSS 120B Medium" },
          { value: "gemini-pro-orchestrator", name: "Gemini Pro Orchestrator" },
        ],
      },
      {
        id: "thought_level",
        category: "thought_level",
        currentValue: "high",
        options: [{ value: "minimal" }, { value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }],
      },
    ],
    models: {
      availableModels: [
        { modelId: "gemini-3.1-pro-low" },
        { modelId: "gemini-3.1-pro-high" },
      ],
    },
  };

  // 1. Without perModelThinking: xhigh must NOT leak onto gemini-3.1-pro, and claude stays null (unprobed -> reasoning: true from PATTERN_CAPABILITIES)
  recordAntigravityAcpAccountCatalog(accId, session);
  const unprobed = getAntigravityAcpAccountCatalog(accId);
  const unprobedById = Object.fromEntries(unprobed.models.map((m) => [m.id, m]));
  assert.deepEqual(unprobedById["gemini-4-neon"].thinkingLevels, ["minimal", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(unprobedById["gemini-3.1-pro"].thinkingLevels, ["low", "high"]);
  assert.equal(unprobedById["claude-sonnet-5-5"].thinkingLevels, null);

  // Merged catalog preserves null for unknown thinkingLevels
  const mergedBefore = getAntigravityAcpMergedModels(() => true);
  assert.equal(mergedBefore.find((m) => m.id === "claude-sonnet-5-5")?.thinkingLevels, null);

  // /v1/models does NOT set reasoning: false for unprobed claude-sonnet-5-5
  let models = getAvailableModels({ all: true }).filter((m) => m.owned_by === "antigravity");
  assert.equal(models.find((m) => m.root === "claude-sonnet-5-5")?.capabilities?.reasoning, true);
  assert.equal(models.find((m) => m.root === "claude-sonnet-5-5")?.capabilities?.tools, true);

  // 2. With perModelThinking probe: exact levels recorded and preserved even across subsequent session records
  const perModelThinking = new Map([
    ["gemini-4-neon", { levels: ["minimal", "low", "medium", "high", "xhigh"], defaultLevel: "high" }],
    ["gemini-3.1-pro", { levels: ["low", "high"], defaultLevel: "low" }],
    ["claude-sonnet-5-5", { levels: ["low", "medium", "high"], defaultLevel: "medium" }],
    ["claude-opus-5-5", { levels: ["low", "medium", "high"], defaultLevel: "medium" }],
    ["gpt-oss-120b-medium", null],
    ["claude-sonnet-4-6", null],
    ["claude-opus-4-6-thinking", null],
    ["gemini-pro-orchestrator", null],
  ]);
  recordAntigravityAcpAccountCatalog(accId, session, { source: "quota", perModelThinking });
  // Simulate a subsequent chat session recording without perModelThinking
  recordAntigravityAcpAccountCatalog(accId, session, { source: "login" });

  models = getAvailableModels({ all: true }).filter((m) => m.owned_by === "antigravity");
  const claudeSonnet = models.find((m) => m.root === "claude-sonnet-5-5");
  const claudeOpus = models.find((m) => m.root === "claude-opus-5-5");
  const gptOss = models.find((m) => m.root === "gpt-oss-120b-medium");
  const geminiPro = models.find((m) => m.root === "gemini-3.1-pro");

  assert.deepEqual(claudeSonnet?.thinking_levels, ["low", "medium", "high"]);
  assert.equal(claudeSonnet?.capabilities?.reasoning, true);
  assert.deepEqual(claudeOpus?.thinking_levels, ["low", "medium", "high"]);
  assert.equal(claudeOpus?.capabilities?.reasoning, true);
  assert.equal(gptOss?.thinking_levels, undefined);
  assert.equal(gptOss?.capabilities?.reasoning, true);
  assert.equal(models.find((m) => m.root === "claude-sonnet-4-6")?.capabilities?.reasoning, true);
  assert.equal(models.find((m) => m.root === "claude-opus-4-6-thinking")?.capabilities?.reasoning, true);
  assert.equal(models.find((m) => m.root === "gemini-pro-orchestrator")?.capabilities?.reasoning, false);
  assert.deepEqual(geminiPro?.thinking_levels, ["low", "high"]);

  setAntigravityAcpEnabled(false);
  setAntigravityAcpProvisionRootForTests(null);
  resetAntigravityAcpCatalogForTests();
  await rm(tmpDir, { recursive: true, force: true });
});
