import test from "node:test";
import assert from "node:assert";
import { injectCaveman, hasCaveman, CAVEMAN_PROMPT } from "../src/services/caveman.js";

test("caveman service - injects into OpenAI payload with existing system message", () => {
  const body = {
    model: "gpt-4o",
    messages: [
      { role: "system", content: "You are an assistant." },
      { role: "user", content: "Explain async/await" },
    ],
  };

  const modified = injectCaveman(body, "openai");
  assert.strictEqual(modified.messages.length, 2);
  assert.ok(modified.messages[0].content.includes("You are an assistant."));
  assert.ok(modified.messages[0].content.includes(CAVEMAN_PROMPT));
});

test("caveman service - injects into OpenAI payload without existing system message", () => {
  const body = {
    model: "gpt-4o",
    messages: [{ role: "user", content: "Explain closures" }],
  };

  const modified = injectCaveman(body, "openai");
  assert.strictEqual(modified.messages.length, 2);
  assert.strictEqual(modified.messages[0].role, "system");
  assert.ok(modified.messages[0].content.includes(CAVEMAN_PROMPT));
});

test("caveman service - injects into Anthropic payload system field", () => {
  const body = {
    model: "claude-3-7-sonnet",
    system: "Base instructions.",
    messages: [{ role: "user", content: "Write a test" }],
  };

  const modified = injectCaveman(body, "claude");
  assert.ok(typeof modified.system === "string");
  assert.ok(modified.system.includes("Base instructions."));
  assert.ok(modified.system.includes(CAVEMAN_PROMPT));
});

test("caveman service - prevents duplicate injection if prompt already present", () => {
  const body = {
    model: "gpt-4o",
    messages: [
      { role: "system", content: `You are an assistant.\n\n${CAVEMAN_PROMPT}` },
      { role: "user", content: "Hello" },
    ],
  };

  const modified = injectCaveman(body, "openai");
  const count = (modified.messages[0].content.match(/minimal filler/g) || []).length;
  assert.strictEqual(count, 1, "Must not inject duplicate Caveman rules");
});

test("caveman service - only recognizes the complete prompt, not incidental wording", () => {
  assert.strictEqual(hasCaveman("This caveman mode has minimal filler."), false);
  assert.strictEqual(hasCaveman("Use high technical density in this answer."), false);
  assert.strictEqual(hasCaveman(CAVEMAN_PROMPT), true);

  const body = { messages: [{ role: "system", content: "Mention caveman in documentation." }] };
  const modified = injectCaveman(body, "openai");
  assert.strictEqual(modified.messages[0].content.includes(CAVEMAN_PROMPT), true);
});

test("caveman service - treats OpenAI developer messages as instructions", () => {
  const body = {
    messages: [
      { role: "developer", content: "Use the project conventions." },
      { role: "user", content: "Hello" },
    ],
  };

  const modified = injectCaveman(body, "openai");
  assert.strictEqual(modified.messages.length, 2);
  assert.strictEqual(modified.messages[0].role, "developer");
  assert.ok(modified.messages[0].content.includes(CAVEMAN_PROMPT));
});

test("caveman service - supports array content on an OpenAI system message", () => {
  const body = {
    messages: [
      { role: "system", content: [{ type: "text", text: "Be concise." }] },
      { role: "user", content: "Hello" },
    ],
  };

  const modified = injectCaveman(body, "openai");
  assert.deepStrictEqual(modified.messages[0].content.at(-1), {
    type: "text",
    text: CAVEMAN_PROMPT,
  });
});

test("caveman service - supports OpenAI Responses instructions and input", () => {
  const withInstructions = injectCaveman({ input: "Hello", instructions: "Be precise." }, "openai-responses");
  assert.ok(withInstructions.instructions.includes(CAVEMAN_PROMPT));

  const withoutInstructions = injectCaveman({ input: [{ type: "message", role: "user", content: "Hello" }] }, "openai-responses");
  assert.strictEqual(withoutInstructions.instructions, CAVEMAN_PROMPT);
});

test("caveman service - supports Gemini systemInstruction parts", () => {
  const body = { contents: [], systemInstruction: { parts: [{ text: "Be precise." }] } };
  const modified = injectCaveman(body, "gemini");
  assert.deepStrictEqual(modified.systemInstruction.parts.at(-1), { text: CAVEMAN_PROMPT });

  const snakeCase = injectCaveman({ system_instruction: { parts: [{ text: "Be precise." }] } }, "gemini");
  assert.deepStrictEqual(snakeCase.system_instruction.parts.at(-1), { text: CAVEMAN_PROMPT });
});

test("caveman service - supports native format enum values", () => {
  assert.ok(injectCaveman({ instructions: "Be precise.", input: "Hello" }, "openai-responses").instructions.includes(CAVEMAN_PROMPT));
  assert.ok(injectCaveman({ contents: [], systemInstruction: { parts: [] } }, "gemini").systemInstruction.parts.at(-1).text === CAVEMAN_PROMPT);
});

test("caveman service - leaves unknown formats unchanged", () => {
  const body = { messages: [{ role: "user", content: "Hello" }] };
  assert.strictEqual(injectCaveman(body, "unknown-format"), body);
});
