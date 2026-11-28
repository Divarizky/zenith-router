export function mapStopReason(reason) {
  if (!["end_turn", "max_tokens", "max_turn_requests", "refusal"].includes(reason)) return null;
  return ["max_tokens", "max_turn_requests"].includes(reason) ? "length" : "stop";
}

export function chunkFrame(value) { return `data: ${JSON.stringify(value)}\n\n`; }

export function quotaErrorPayload(bucket, resetAt, now = Date.now()) {
  const reset = Number.isFinite(resetAt) ? resetAt : null;
  return { bucket, reset_at: reset ? new Date(reset).toISOString() : null, retry_after: reset ? Math.max(1, Math.ceil((reset - now) / 1000)) : 300 };
}

export function createTurnCollector(sessionId) {
  const chunks = [];
  return { onUpdate(params) {
    const update = params?.update;
    if (params?.sessionId === sessionId && update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && typeof update.content.text === "string") chunks.push(update.content.text);
  }, text() { return chunks.join(""); } };
}
