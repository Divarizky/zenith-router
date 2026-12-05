import { escapeHtml } from "../../html.js";
import { getProviderIconPath } from "../../assets.js";
import { fmtNum, relWhen, originLabel, toneClass, toneEmoji, fmtCountdown, fmtUsd } from "./formatters.js";

/**
 * Recent requests list beside the topology:
 * model, in/out tokens, and when the request finished.
 */
export function renderRecentPanel(recent) {
  const originPart = (r) => (originLabel(r) ? `${originLabel(r)} &rarr; ` : "");

  const rows = recent
    .map(
      (r) => `
        <li class="recent-item">
          <div class="recent-line">
            <code class="recent-model">${originPart(r)}${escapeHtml(r.model)}</code>
            <span class="recent-when">${relWhen(r.timestamp)}</span>
          </div>
          <div class="recent-io">in ${fmtNum(r.input_tokens)} · out ${fmtNum(r.output_tokens)}${r.cache_read_tokens > 0 ? ` · cache ${fmtNum(r.cache_read_tokens)}` : ""}</div>
        </li>`
    )
    .join("");
  return `
    <aside class="recent-panel">
      <div class="recent-head"><span>Recent Requests</span><span class="pill" id="recent-count">${recent.length}</span></div>
      <div id="recent-body">
      ${recent.length === 0 ? `<p class="recent-empty">No requests yet</p>` : `<ul class="recent-list">${rows}</ul>`}
      </div>
    </aside>`;
}
/** Render a 14-segment physical VU meter */
export function renderVuMeter(pct, isExhausted = false) {
  if (pct == null) return "";
  const TOTAL_SEGMENTS = 14;
  let activeSegments = Math.round((Math.max(0, Math.min(100, pct)) / 100) * TOTAL_SEGMENTS);
  if (activeSegments === 0 && (pct > 0 || isExhausted)) {
    activeSegments = 1;
  }
  let toneClass = "tone-ok";
  if (pct < 25 || isExhausted) {
    toneClass = "tone-bad";
  } else if (pct < 60) {
    toneClass = "tone-warn";
  }
  const segs = [];
  for (let i = 0; i < TOTAL_SEGMENTS; i++) {
    const isActive = i < activeSegments;
    segs.push(`<div class="vu-seg${isActive ? ` on ${toneClass}` : ""}"></div>`);
  }
  return `<div class="vu-meter">${segs.join("")}</div>`;
}
/**
 * Normalize one connection's quota object into progress rows:
 * { label, remaining (0–100|null when unlimited), used line, reset time }.
 */
export function quotaRows(q) {
  if (!q) return [];
  const rows = [];
  const unit = q.unit;

  // Per-model buckets: one bar per model.
  if (q.quotas && typeof q.quotas === "object" && Object.keys(q.quotas).length > 0) {
    for (const [modelKey, r] of Object.entries(q.quotas)) {
      rows.push({
        label: r.displayName || modelKey,
        remaining: bucketPct(r),
        used: r.usedLabel || `${Number(r.used || 0).toLocaleString()} / ${Number(r.total || 0).toLocaleString()}`,
        reset: r.resetAt || null,
      });
    }
    if (rows.length > 0) return rows;
  }

  if (unit === "percent") {
    if (q.used_percent != null || q.remaining_percent != null) {
      const used = Number(q.used_percent) || 0;
      const rem = q.remaining_percent != null ? Number(q.remaining_percent) : Math.max(0, 100 - used);
      rows.push({ label: "Primary window", remaining: rem, used: used + "% used", reset: q.reset_time });
    }
    if (q.secondary_used_percent != null) {
      const rem = Math.max(0, 100 - Number(q.secondary_used_percent));
      rows.push({ label: "Secondary window", remaining: rem, used: Number(q.secondary_used_percent) + "% used", reset: q.secondary_reset_time });
    }
  } else if (unit === "coding_plan") {
    for (const [key, label] of [["session_quota", "PaaS 5h"], ["weekly_quota", "PaaS Mingguan"]]) {
      const part = q[key];
      if (!part) continue;
      const used = Number(part.used_percent) || 0;
      rows.push({ label, remaining: Math.max(0, 100 - used), used: used + "% used", reset: part.reset_time });
    }
    // ZCode Start-Plan: jatah harian per model dari plan_token.
    if (Array.isArray(q.plan_quota)) {
      for (const b of q.plan_quota) {
        const rem = b.remaining_percent != null ? Math.max(0, Math.min(100, Number(b.remaining_percent))) : null;
        const total = Number(b.total_units) || 0;
        const left = Number(b.remaining_units);
        const usedLine = total > 0 && Number.isFinite(left)
          ? left.toLocaleString() + " / " + total.toLocaleString() + " " + (b.unit_type || "tokens")
          : b.name || "Start-Plan";
        rows.push({ label: "Start-Plan Harian" + (b.name && b.name !== "Daily Model Quota" ? " · " + b.name : ""), remaining: rem, used: usedLine, reset: null });
      }
    }
  } else if (unit === "credits_usd") {
    if (q.limit != null) {
      const limit = Number(q.limit);
      const rem = limit > 0 ? Math.max(0, Math.min(100, (Number(q.remaining) / limit) * 100)) : 0;
      rows.push({ label: "Credits", remaining: rem, used: fmtUsd(q.usage) + " / " + fmtUsd(q.limit), reset: null });
    } else {
      rows.push({ label: "Credits", remaining: null, used: q.usage != null ? fmtUsd(q.usage) + " used" : "Unlimited", reset: null });
    }
  } else if (unit === "subscription") {
    rows.push({ label: "Plan", remaining: null, used: q.plan || "Subscription", reset: null });
  } else if (unit === "tier") {
    rows.push({
      label: "Tier",
      remaining: null,
      used: [q.tier, q.available_models_count ? q.available_models_count + " models" : ""].filter(Boolean).join(" · "),
      reset: null,
    });
  }

  if (rows.length === 0) {
    if (q.buckets && typeof q.buckets === "object" && Object.keys(q.buckets).length > 0) {
      for (const [bKey, bInfo] of Object.entries(q.buckets)) {
        const bLabel = bKey === "claude_gpt" ? "Claude & GPT" : bKey === "gemini" ? "Gemini Models" : bKey;
        const rem = bInfo?.remainingPercentage ?? bInfo?.remainingPercent ?? (bInfo?.status === "limited" ? 0 : null);
        rows.push({ label: bLabel, remaining: rem, used: bInfo?.usedLabel || (bInfo?.status === "limited" ? "Limited" : `${Math.round(rem)}% remaining`), reset: bInfo?.resetAt || null });
      }
    } else if (q.type === "reset_time") {
      const statusLabel = q.status === "limited" ? "Limited" : (q.plan || "Antigravity ACP");
      for (const label of ["Gemini Models", "Claude & GPT"]) rows.push({ label, remaining: q.status === "limited" ? 0 : 100, used: statusLabel, reset: q.reset_at || null });
    } else if (typeof q.remaining === "number") {
      const suffix = unit && unit !== "unknown" ? " " + unit : "";
      rows.push({ label: "Quota", remaining: null, used: q.remaining.toLocaleString() + suffix + " left", reset: q.reset_time || null });
    }
  }
  return rows;
}

/** Persentase sisa dari bucket kuota, skala 0..100. */
export function bucketPct(bucket) {
  if (!bucket) return null;
  const value =
    bucket.remainingPercentage != null
      ? Number(bucket.remainingPercentage)
      : Number(bucket.total) > 0 && bucket.remaining != null
        ? (Number(bucket.remaining) / Number(bucket.total)) * 100
        : null;
  if (value == null || Number.isNaN(value)) return null;
  return Math.max(0, Math.min(100, value));
}

/** Habis berarti nol sisa dan reset belum lewat, sama dengan gate routing. */
export function isExhaustedNow(pct, reset) {
  return pct === 0 && Number(reset || 0) > Date.now();
}

/** Quota card for one account. */
export function renderQuotaCard(s, index = 0) {
  const q = s.quota;
  const rows = quotaRows(q);
  if (rows.length === 0) rows.push({ label: "Quota", remaining: null, used: q?.error ? String(q.error) : "No quota data yet", reset: null });
  const statusPill = s.is_exhausted
    ? `<span class="pill pill-danger">Kuota Habis</span>`
    : s.is_active === 0
      ? `<span class="pill">Disabled</span>`
      : `<span class="pill pill-success">OK</span>`;
  const initials = String(s.provider || "?").slice(0, 2).toUpperCase();
  const iconSrc = getProviderIconPath(s.provider);
  const iconHtml = iconSrc
    ? `<img src="${escapeHtml(iconSrc)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display=''" style="width:24px;height:24px;object-fit:contain;border-radius:4px;" /><span style="display:none;">${escapeHtml(initials)}</span>`
    : `<span>${escapeHtml(initials)}</span>`;
  const planPill = q?.plan || (q?.unit === "tier" && q?.tier ? q.tier : "");
  const planPillHtml = planPill
    ? `<span class="pill">${escapeHtml(planPill)}</span>`
    : "";
  const MAX_VISIBLE_ROWS = 4;

  const rowHtml = (r) => {
    const unlimited = r.remaining === null || r.remaining === undefined;
    const pct = unlimited ? null : Math.round(Math.max(0, Math.min(100, r.remaining)));
    const tone = unlimited ? "" : toneClass(r.remaining);
    const countdown = fmtCountdown(r.reset);
    const parts = [r.used];
    if (!unlimited) parts.push(`${toneEmoji(r.remaining)} ${pct}%`);
    if (countdown) parts.push(`Reset ${countdown}`);
    const meta = parts.join(" · ");
    const isExhausted = s.is_exhausted || isExhaustedNow(r.remaining, r.reset);
    const vuMeterHtml = unlimited ? "" : renderVuMeter(pct, isExhausted);
    return `
        <div class="q-row">
          <div class="q-row-top">
            <span class="q-label">${escapeHtml(r.label)}</span>
            <span class="q-meta" title="${escapeHtml(meta)}">${escapeHtml(meta)}</span>
          </div>
          ${vuMeterHtml}
          ${unlimited ? "" : `<div class="q-bar" style="display:none;"><i class="${tone}" style="width: ${pct}%"></i></div>`}
          ${r.levelsHtml ? `<div class="q-levels">${r.levelsHtml}</div>` : ""}
        </div>`;
  };

  // Pinned rows are always shown in place; the rest fill the remaining slots.
  const pinned = rows.filter((r) => r.pinned);
  const rest = rows.filter((r) => !r.pinned);
  const room = Math.max(0, MAX_VISIBLE_ROWS - pinned.length);
  const visible = [...pinned, ...rest.slice(0, room)];
  const hidden = rest.slice(room);
  const body =
    visible.map(rowHtml).join("") +
    (hidden.length
      ? `<details class="q-more"><summary>Tampilkan ${hidden.length} baris lagi</summary><div class="q-rows">${hidden.map(rowHtml).join("")}</div></details>`
      : "");

  const updated = q?.updated_at ? `<span>Updated ${relWhen(q.updated_at)}</span>` : "<span>Not synced yet</span>";
  const acctRef = `ACCOUNT #${String(index + 1).padStart(2, "0")}`;
  const providerUpper = escapeHtml(String(s.provider || "GEN").toUpperCase());

  return `
    <div class="quota-card">
      <div class="hw-screw hw-screw-tl"></div>
      <div class="hw-screw hw-screw-tr"></div>
      <div class="hw-screw hw-screw-bl"></div>
      <div class="hw-screw hw-screw-br"></div>
      <div class="q-meta-bar">
        <div class="q-meta-bar-left">
          <span class="cargo-tag">[${acctRef} · ${providerUpper}]</span>
        </div>
        <div class="q-meta-bar-right">
          ${planPillHtml}
          ${statusPill}
        </div>
      </div>
      <div class="q-head">
        <div class="q-head-left">
          <div class="q-icon">${iconHtml}</div>
          <div class="q-name">
            <strong>${escapeHtml(s.name || s.provider)}</strong>
            <div class="q-name-badges">
              <span class="pill">${escapeHtml(s.provider)}</span>
            </div>
          </div>
        </div>
        <div class="mini-barcode" aria-hidden="true">
          <i></i><i class="w"></i><i></i><i class="m"></i><i></i><i class="w"></i><i></i>
        </div>
      </div>
      <div class="q-body">${body}</div>
      <div class="q-foot">
        <span class="q-updated">${updated}${q?.passive === true ? ' · <span class="passive-note">LOCAL TELEMETRY</span>' : ""}</span>
        <form action="/dashboard/quota/sync" method="POST" style="margin: 0;">
          <input type="hidden" name="id" value="${escapeHtml(String(s.id || ''))}" />
          <button type="submit" class="btn-sync-channel">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
            <span>Sync</span>
          </button>
        </form>
      </div>
    </div>`;
}
