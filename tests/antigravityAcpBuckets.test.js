import test from "node:test";
import assert from "node:assert/strict";
import {
  BUCKETS,
  normalizeGroupKey,
  parseGroupModelsNote,
  bucketForModel,
} from "../src/services/antigravityAcp/buckets.js";

test("BUCKETS constants are defined", () => {
  assert.equal(BUCKETS.gemini, "Gemini Models");
  assert.equal(BUCKETS.claude_gpt, "Claude & GPT models");
});

test("normalizeGroupKey: normalizes group labels", () => {
  assert.equal(normalizeGroupKey("Gemini Models"), "gemini");
  assert.equal(normalizeGroupKey("gemini"), "gemini");
  assert.equal(normalizeGroupKey("Claude and GPT models"), "claude_gpt");
  assert.equal(normalizeGroupKey("Claude & GPT models"), "claude_gpt");
  assert.equal(normalizeGroupKey("GPT models"), "claude_gpt");
  assert.equal(normalizeGroupKey("Claude 3.7"), "claude_gpt");
  assert.equal(normalizeGroupKey("Imagen 3 Generation"), "imagen_3_generation");
  assert.equal(normalizeGroupKey(""), "unknown");
});

test("parseGroupModelsNote: parses italic notes line", () => {
  const line1 = "  *(Models within this group: gemini-2.5-pro, gemini-2.5-flash)*";
  assert.deepEqual(parseGroupModelsNote(line1), ["gemini-2.5-pro", "gemini-2.5-flash"]);

  const line2 = "*(Models within this group: claude-3-7-sonnet, gpt-4o)*";
  assert.deepEqual(parseGroupModelsNote(line2), ["claude-3-7-sonnet", "gpt-4o"]);

  const line3 = "*Models within this group: `model-a`, `model-b`*";
  assert.deepEqual(parseGroupModelsNote(line3), ["model-a", "model-b"]);

  assert.equal(parseGroupModelsNote("- **Gemini Models**"), null);
  assert.equal(parseGroupModelsNote("random text"), null);
});

test("bucketForModel: prioritizes groupMap and falls back to regex", () => {
  const groupMap = {
    gemini: ["custom-model-g"],
    claude_gpt: ["custom-model-c"],
  };

  assert.equal(bucketForModel("custom-model-g", groupMap), "gemini");
  assert.equal(bucketForModel("custom-model-c", groupMap), "claude_gpt");

  // Fallback to regex when not in groupMap
  assert.equal(bucketForModel("gemini-4-hydrogen"), "gemini");
  assert.equal(bucketForModel("claude-sonnet-4-6"), "claude_gpt");
  assert.equal(bucketForModel("gpt-4o"), "claude_gpt");
  assert.equal(bucketForModel("other-unknown-model"), "gemini");
});
