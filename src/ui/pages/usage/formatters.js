/** Compact token count for the Recent Requests list. */
export function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(1) + "K";
  return String(n);
}

/** Relative time label for a usage timestamp (ms epoch). */
export function relWhen(ts) {
  const diff = Math.max(0, Date.now() - Number(ts || 0));
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + "m ago";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "h ago";
  const d = Math.floor(h / 24);
  return d + "d ago";
}

/**
 * Share of input tokens served from the upstream prompt cache. Rows recorded
 * before the cache columns existed count as zero cache.
 */
export function cacheHitLabel(summary) {
  if (!summary.total_input_tokens) return "Belum ada token masukan";
  const pct = (summary.total_cache_read_tokens / summary.total_input_tokens) * 100;
  return `${pct.toFixed(1)}% dari token masukan`;
}

/**
 * Origin shown before the arrow: the model or combo the client actually asked for.
 * `fallback_from` only exists after a real failover and wins over `combo_name`,
 * because the combo recorded there is the one that ended up answering, not the
 * one the client requested.
 */
export function originLabel(row) {
  return row.fallback_from || row.combo_name || "";
}
/** Remaining percentage tone: green >70, yellow 30–70, red <30. */
export function toneClass(remaining) {
  if (remaining > 70) return "q-ok";
  if (remaining >= 30) return "q-warn";
  return "q-bad";
}

export function toneEmoji(remaining) {
  if (remaining > 70) return "🟢";
  if (remaining >= 30) return "🟡";
  return "🔴";
}

/** Countdown to a reset timestamp, "12m", "3h 12m", "1d 4h 5m". */
export function fmtCountdown(resetTime) {
  if (!resetTime) return "";
  try {
    const diff = new Date(resetTime) - new Date();
    if (diff <= 0) return "";
    const totalMinutes = Math.ceil(diff / 60000);
    if (totalMinutes < 60) return totalMinutes + "m";
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    if (h < 24) return h + "h " + m + "m";
    const d = Math.floor(h / 24);
    return d + "d " + (h % 24) + "h " + m + "m";
  } catch {
    return "";
  }
}
export function fmtUsd(n) {
  return "$" + (Number(n) || 0).toFixed(2);
}
