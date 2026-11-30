import test from "node:test";
import assert from "node:assert";
import { condenseContent, condenseMessages, condenseResponsesInput, condenseGeminiContents } from "../src/services/rtk.js";

test("rtk service - suppresses consecutive duplicate lines", () => {
  const repeatingLog = [
    "info: initializing server",
    "debug: checking connection heartbeats",
    "debug: checking connection heartbeats",
    "debug: checking connection heartbeats",
    "debug: checking connection heartbeats",
    "debug: checking connection heartbeats",
    "info: server started successfully",
  ].join("\n");

  const result = condenseContent(repeatingLog);
  assert.ok(result.condensedText.includes("info: initializing server"));
  assert.ok(result.condensedText.includes("info: server started successfully"));
  assert.ok(result.condensedText.includes("duplicate lines suppressed"));
  assert.ok(result.savedChars > 0);
  assert.ok(result.savedTokensEstimate > 0);
  assert.ok(result.condensedLength < result.originalLength);
});

test("rtk service - preserves code blocks intact", () => {
  const codeContent = `Here is the code implementation:

\`\`\`javascript
function calculateSum(a, b) {
  // line 1
  // line 1
  // line 1
  // line 1
  return a + b;
}
\`\`\`

Hope this helps!`;

  const result = condenseContent(codeContent);
  // Code block inside markdown must NOT be stripped or altered
  assert.ok(result.condensedText.includes("function calculateSum(a, b)"));
  assert.ok(result.condensedText.includes("return a + b;"));
  assert.strictEqual(result.condensedText, codeContent);
});

test("rtk service - preserves consecutive blank lines without collapsing (Option C)", () => {
  const textWithBlankLines = "first line\n\n\n\nsecond line";
  const result = condenseContent(textWithBlankLines);
  assert.strictEqual(result.condensedText, textWithBlankLines);
});

test("rtk service - suppresses only when repeatCount >= 3 and compression saves space", () => {
  const twoRepeats = "item 1\nitem 1\nitem 2";
  const res2 = condenseContent(twoRepeats);
  assert.strictEqual(res2.condensedText, twoRepeats, "2 identical lines are not suppressed");

  const shortRepeats = "ok\nok\nok";
  const shortResult = condenseContent(shortRepeats);
  assert.strictEqual(shortResult.condensedText, shortRepeats, "a marker must not increase output size");
  assert.strictEqual(shortResult.savedChars, 0);

  const longLine = "a sufficiently long repeated log line that benefits from compression";
  const threeRepeats = `${longLine}\n${longLine}\n${longLine}\nitem 2`;
  const res3 = condenseContent(threeRepeats);
  assert.ok(res3.condensedText.includes("duplicate lines suppressed"));
  assert.ok(res3.condensedLength < res3.originalLength);
  assert.ok(res3.savedChars > 0);
});

test("rtk service - preserves an unterminated code fence through end of text", () => {
  const text = `Before\n\`\`\`javascript\nrepeated code line\nrepeated code line\nrepeated code line\nAfter`;
  const result = condenseContent(text);
  assert.strictEqual(result.condensedText, text);
  assert.strictEqual(result.savedChars, 0);
});

test("rtk service - condenseMessages processes messages array and tracks metrics", () => {
  const messages = [
    { role: "system", content: "You are a coding agent." },
    {
      role: "user",
      content: `Here are the build logs:\n${"npm install verbose line\n".repeat(10)}Done`,
    },
  ];

  const result = condenseMessages(messages);
  assert.strictEqual(result.messages.length, 2);
  assert.ok(result.totalSavedChars > 0);
  assert.ok(result.totalSavedTokens > 0);
  assert.ok(result.messages[1].content.includes("duplicate lines suppressed"));
  assert.ok(result.messages[1].content.includes("Done"));
});

test("rtk service - condenses Responses user input but preserves non-user items", () => {
  const line = "a long repeated Responses input line";
  const result = condenseResponsesInput([
    { type: "message", role: "user", content: `${line}\n${line}\n${line}` },
    { type: "function_call_output", output: `${line}\n${line}\n${line}` },
  ]);
  assert.ok(result.input[0].content.includes("duplicate lines suppressed"));
  assert.strictEqual(result.input[1].output, `${line}\n${line}\n${line}`);
  assert.ok(result.totalSavedChars > 0);
});

test("rtk service - condenses Gemini user text parts only", () => {
  const line = "a long repeated Gemini input line";
  const result = condenseGeminiContents([
    { role: "user", parts: [{ text: `${line}\n${line}\n${line}` }] },
    { role: "model", parts: [{ text: `${line}\n${line}\n${line}` }] },
  ]);
  assert.ok(result.contents[0].parts[0].text.includes("duplicate lines suppressed"));
  assert.strictEqual(result.contents[1].parts[0].text, `${line}\n${line}\n${line}`);
  assert.ok(result.totalSavedChars > 0);
});
