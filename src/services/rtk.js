/**
 * RTK (Reduced Token Kit)
 * In-process prompt and tool-output condenser
 */

function hasCompressibleRun(text) {
  let lineStart = 0;
  let previousLine = null;
  let repeatCount = 0;

  while (lineStart <= text.length) {
    const newlineIndex = text.indexOf("\n", lineStart);
    const lineEnd = newlineIndex === -1 ? text.length : newlineIndex;
    const line = text.slice(lineStart, lineEnd);

    if (line === previousLine) {
      repeatCount++;
    } else {
      previousLine = line;
      repeatCount = 1;
    }

    if (repeatCount >= 3 && line.trim() !== "") return true;
    if (newlineIndex === -1) break;
    lineStart = newlineIndex + 1;
  }

  return false;
}

function deduplicateLines(text) {
  if (!text.includes("\n") || !hasCompressibleRun(text)) return text;

  const lines = text.split("\n");
  const result = [];

  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i]) j++;

    const repeatCount = j - i;
    const line = lines[i];
    const marker = `[... ${repeatCount - 1} duplicate lines suppressed ...]`;
    const originalRun = lines.slice(i, j).join("\n");
    const condensedRun = `${line}\n${marker}`;

    // Blank lines never get suppressed, and short runs do not qualify.
    // Keep the original run if the marker would make it longer.
    if (line.trim() !== "" && repeatCount >= 3 && condensedRun.length < originalRun.length) {
      result.push(line, marker);
    } else {
      result.push(...lines.slice(i, j));
    }

    i = j;
  }

  return result.join("\n");
}

/**
 * Condense text while safely preserving markdown code blocks. Exported for the
 * unit tests of this pure function; production reaches it through
 * `condenseMessages`, and the pipeline entry point is `applyTokenSaver`.
 */
export function condenseContent(text) {
  if (!text || typeof text !== "string") {
    return {
      condensedText: text,
      originalLength: 0,
      condensedLength: 0,
      savedChars: 0,
      savedTokensEstimate: 0,
    };
  }

  const originalLength = text.length;

  // Avoid scanning and rebuilding text that cannot contain a compressible run.
  if (!text.includes("\n") || !hasCompressibleRun(text)) {
    return {
      condensedText: text,
      originalLength,
      condensedLength: originalLength,
      savedChars: 0,
      savedTokensEstimate: 0,
    };
  }

  // Walk fence pairs explicitly so an unmatched opening fence protects the
  // remainder of the text as code instead of treating it as prose.
  const processedSegments = [];
  let cursor = 0;
  while (cursor < text.length) {
    const openingFence = text.indexOf("```", cursor);
    if (openingFence === -1) {
      processedSegments.push(deduplicateLines(text.slice(cursor)));
      cursor = text.length;
      break;
    }

    processedSegments.push(deduplicateLines(text.slice(cursor, openingFence)));
    const closingFence = text.indexOf("```", openingFence + 3);
    if (closingFence === -1) {
      processedSegments.push(text.slice(openingFence));
      cursor = text.length;
      break;
    }

    const codeEnd = closingFence + 3;
    processedSegments.push(text.slice(openingFence, codeEnd));
    cursor = codeEnd;
  }

  const condensedText = processedSegments.join("");
  const condensedLength = condensedText.length;
  const savedChars = originalLength - condensedLength;
  const savedTokensEstimate = Math.ceil(savedChars / 4);

  return {
    condensedText,
    originalLength,
    condensedLength,
    savedChars,
    savedTokensEstimate,
  };
}

/**
 * Condense an array of messages.
 * Only user-typed text is touched: tool results carry raw file contents that agents
 * later match exactly when editing, and assistant turns are the model's own output.
 *
 * Exported for the unit tests of this pure function; the pipeline entry point
 * is `applyTokenSaver` in tokenSaver.js, not this file.
 */
function emptyStats() {
  return { totalSavedChars: 0, totalSavedTokens: 0 };
}

function addStats(stats, result) {
  stats.totalSavedChars += result.savedChars;
}

function condenseTextValue(value, stats) {
  if (typeof value !== "string") return value;
  const result = condenseContent(value);
  addStats(stats, result);
  return result.condensedText;
}

function condenseUserContent(content, stats, partType = "text") {
  if (typeof content === "string") return condenseTextValue(content, stats);
  if (!Array.isArray(content)) return content;

  return content.map((part) => {
    if (!part || typeof part !== "object" || typeof part.text !== "string") return part;
    if (part.type !== undefined && part.type !== partType && part.type !== "text" && part.type !== "input_text") return part;
    return { ...part, text: condenseTextValue(part.text, stats) };
  });
}

/** Condense user messages in OpenAI/Claude-shaped payloads. */
export function condenseMessages(messages) {
  if (!Array.isArray(messages)) return { messages, ...emptyStats() };

  const stats = emptyStats();
  const newMessages = messages.map((msg) => {
    if (!msg || msg.role !== "user" || !msg.content) return msg;
    return { ...msg, content: condenseUserContent(msg.content, stats) };
  });

  return {
    messages: newMessages,
    ...stats,
    totalSavedTokens: Math.ceil(stats.totalSavedChars / 4),
  };
}

/** Condense user input items in the OpenAI Responses request format. */
export function condenseResponsesInput(input) {
  const stats = emptyStats();
  if (typeof input === "string") {
    const condensed = condenseTextValue(input, stats);
    return { input: condensed, ...stats, totalSavedTokens: Math.ceil(stats.totalSavedChars / 4) };
  }
  if (!Array.isArray(input)) return { input, ...stats };

  const newInput = input.map((item) => {
    if (!item || item.role !== "user" || !item.content) return item;
    return { ...item, content: condenseUserContent(item.content, stats, "input_text") };
  });
  return { input: newInput, ...stats, totalSavedTokens: Math.ceil(stats.totalSavedChars / 4) };
}

/** Condense text parts in Gemini user contents without touching model/system turns. */
export function condenseGeminiContents(contents) {
  const stats = emptyStats();
  if (!Array.isArray(contents)) return { contents, ...stats };

  const newContents = contents.map((content) => {
    if (!content || content.role !== "user" || !Array.isArray(content.parts)) return content;
    return {
      ...content,
      parts: content.parts.map((part) => {
        if (!part || typeof part.text !== "string") return part;
        return { ...part, text: condenseTextValue(part.text, stats) };
      }),
    };
  });
  return { contents: newContents, ...stats, totalSavedTokens: Math.ceil(stats.totalSavedChars / 4) };
}
