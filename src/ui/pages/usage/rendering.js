import { getUsageStats, getRecentUsage } from "../../../services/usage.js";
import { getAllQuotaStatus } from "../../../services/quota.js";
import { hasQuotaFetcher } from "../../../services/quota/index.js";
import { getQuotaSyncIntervalMs } from "../../../services/quotaSync.js";
import { renderLayout } from "../../layout.js";
import { escapeHtml } from "../../html.js";
import { t, DEFAULT_LANGUAGE } from "../../i18n/index.js";
import { cacheHitLabel } from "./formatters.js";
import { quotaRows, renderQuotaCard, renderRecentPanel } from "./quotaCards.js";
import { buildTopologyData, renderTopologyPane } from "./topology.js";

/**
 * Render Usage Analytics and Quota page
 */
export function renderUsagePage(port = 20120, query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const stats = getUsageStats({ days: 30 });
  // Hide accounts whose provider exposes no quota data. Fetcher-backed accounts stay
  // until they have been synced (so Sync is reachable) or when they report an error.
  const quotas = getAllQuotaStatus().filter((s) => {
    if (s.provider === "antigravity" || s.provider === "antigravity-acp") return true;
    const q = s.quota;
    if (q && (q.error || quotaRows(q).length > 0)) return true;
    return hasQuotaFetcher(s.provider) && !q?.updated_at;
  });
  const topology = buildTopologyData(stats);
  const recent = getRecentUsage(10);

  const syncedNotice =
    query.synced === "1" || query.synced === "true"
      ? `<div class="notice notice-ok"><span>${escapeHtml(t("usage.sync_success_notice", {}, currentLang))}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
      : "";
  // Auto sync runs on a server timer; the label tells the user when it happens.
  const syncIntervalMs = getQuotaSyncIntervalMs();
  const autoSyncLabel = syncIntervalMs
    ? t("usage.auto_sync_every", { minutes: Math.round(syncIntervalMs / 60000) }, currentLang)
    : t("usage.auto_sync_off", {}, currentLang);

  const inputTokensVal = Number(stats.summary.total_input_tokens) || 0;
  const cacheReadTokensVal = Number(stats.summary.total_cache_read_tokens) || 0;
  const cacheHitPct = inputTokensVal > 0 ? (cacheReadTokensVal / inputTokensVal) * 100 : null;
  const hitBadgeHtml = cacheHitPct != null
    ? `<span class="hit-tag">${cacheHitPct.toFixed(1)}% HIT</span>`
    : `<span class="cargo-tag">NO CACHE HITS</span>`;

  // Maximum tokens for model & account sparkbars
  const maxModelTokens = Math.max(1, ...(stats.by_model || []).map((m) => Number(m.total_tokens) || 0));
  const maxAccountTokens = Math.max(1, ...(stats.by_account || []).map((a) => Number(a.total_tokens) || 0));

  const content = `
    ${syncedNotice}
    <div class="card">
      <h3>${escapeHtml(t("usage.router_topology", {}, currentLang))}</h3>
      <p class="hint">${escapeHtml(t("usage.router_topology_hint", {}, currentLang))}</p>
      <div class="topo-layout">
        <div class="topo-main">${renderTopologyPane(topology)}</div>
        ${renderRecentPanel(recent)}
        <div class="topology-legend">
          <span><i class="dot dot-router"></i>${escapeHtml(t("usage.legend_master", {}, currentLang))}</span>
          <span><i class="dot dot-active"></i>${escapeHtml(t("usage.legend_active", {}, currentLang))}</span>
          <span><i class="dot dot-last"></i>${escapeHtml(t("usage.legend_last", {}, currentLang))}</span>
          <span><i class="dot dot-idle"></i>${escapeHtml(t("usage.legend_idle", {}, currentLang))}</span>
        </div>
      </div>
    </div>

    <!-- Section 1: Usage Telemetry Strip -->
    <div class="editorial-section">
      <div class="telemetry-strip">
        <div class="telemetry-strip-header">
          <div class="telemetry-strip-header-left">
            <span class="duct-tape-tag">USAGE TELEMETRY // 30D</span>
          </div>
          <div class="mini-barcode" aria-hidden="true">
            <i class="w"></i><i></i><i class="m"></i><i></i><i class="w"></i><i></i><i class="m"></i><i class="w"></i><i></i>
          </div>
        </div>
        <div class="telemetry-grid">
          <div class="telemetry-cell">
            <div class="telemetry-cell-label">${escapeHtml(t("usage.stat_total_requests", {}, currentLang))}</div>
            <div class="telemetry-cell-value">${Number(stats.summary.total_requests || 0).toLocaleString()}</div>
            <div class="telemetry-cell-sub">${t("usage.stat_avg_duration", { duration: stats.summary.avg_duration_ms }, currentLang)}</div>
          </div>
          <div class="telemetry-cell">
            <div class="telemetry-cell-label">${escapeHtml(t("usage.stat_input_tokens", {}, currentLang))}</div>
            <div class="telemetry-cell-value">${Number(stats.summary.total_input_tokens || 0).toLocaleString()}</div>
            <div class="telemetry-cell-sub">Prompt ingress &middot; ${escapeHtml(t("usage.stat_input_sub", {}, currentLang))}</div>
          </div>
          <div class="telemetry-cell">
            <div class="telemetry-cell-label">${escapeHtml(t("usage.stat_output_tokens", {}, currentLang))}</div>
            <div class="telemetry-cell-value">${Number(stats.summary.total_output_tokens || 0).toLocaleString()}</div>
            <div class="telemetry-cell-sub">Completion egress &middot; ${escapeHtml(t("usage.stat_output_sub", {}, currentLang))}</div>
          </div>
          <div class="telemetry-cell">
            <div class="telemetry-cell-label">${escapeHtml(t("usage.stat_combined_tokens", {}, currentLang))}</div>
            <div class="telemetry-cell-value">${Number(stats.summary.total_tokens || 0).toLocaleString()}</div>
            <div class="telemetry-cell-sub">Total throughput &middot; ${escapeHtml(t("usage.stat_combined_sub", {}, currentLang))}</div>
          </div>
          <div class="telemetry-cell is-highlight">
            <div class="telemetry-cell-label">
              <span>${escapeHtml(t("usage.stat_cache_tokens", {}, currentLang))}</span>
              ${hitBadgeHtml}
            </div>
            <div class="telemetry-cell-value">${Number(stats.summary.total_cache_read_tokens || 0).toLocaleString()}</div>
            <div class="telemetry-cell-sub">${cacheHitLabel(stats.summary)}</div>
          </div>
          <div class="telemetry-cell is-highlight" id="rtk-telemetry-cell">
            <div class="telemetry-cell-label">
              <span>RTK TOKEN SAVED</span>
              <span class="hit-tag" id="rtk-pct-badge">GATEWAY</span>
            </div>
            <div class="telemetry-cell-value" id="rtk-combined-saved">${Number(stats.summary.total_saved_tokens || 0).toLocaleString()}</div>
            <div class="telemetry-cell-sub" id="rtk-saved-sub">Gateway: ${Number(stats.summary.total_saved_tokens || 0).toLocaleString()} tok &middot; CLI: loading...</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card" id="rtk-cli-usage-card" style="margin-top:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div>
          <h3 style="margin:0;">RTK Token Killer Monitoring</h3>
          <p class="hint" id="rtk-usage-summary" style="margin:4px 0 0;">Memuat metrik rtk-ai/rtk...</p>
        </div>
        <a href="/dashboard/settings#tokensaver" class="btn btn-sm">Kelola Harness &amp; CLI</a>
      </div>
      <div id="rtk-top-commands" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;"></div>
    </div>

    <!-- Section 2: Quota Channel Modules [ACCOUNT #xx · PROVIDER] -->
    <div class="editorial-section">
      <div class="channels-section">
        <div class="channels-header">
          <div class="channels-header-left">
            <span class="duct-tape-tag">QUOTA CHANNELS</span>
            <div class="channels-title-row">
              <h3>${escapeHtml(t("usage.quotas_title", {}, currentLang))}</h3>
              <span class="cargo-tag">${autoSyncLabel}</span>
            </div>
          </div>
          <form action="/dashboard/quota/sync/all" method="POST" style="margin: 0;">
            <button type="submit" class="btn-sync-all" title="${escapeHtml(t("usage.sync_all_title", {}, currentLang))}" aria-label="${escapeHtml(t("usage.sync_all_title", {}, currentLang))}">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
              <span>SYNC ALL</span>
            </button>
          </form>
        </div>
        ${
          quotas.length === 0
            ? `<div class="empty"><p class="big">${escapeHtml(t("usage.empty_quotas", {}, currentLang))}</p><p>${escapeHtml(t("usage.empty_quotas_hint", {}, currentLang))}</p></div>`
            : `<div class="quota-grid">${quotas.map((q, idx) => renderQuotaCard(q, idx)).join("")}</div>`
        }
      </div>
    </div>

    <!-- Section 3: Editorial Ledger Tables -->
    <div class="editorial-section">
      <div class="ledgers-grid">
        <div class="ledger-card">
          <div class="ledger-header">
            <div class="ledger-header-left">
              <span class="duct-tape-tag">TOKEN BY MODEL</span>
            </div>
            <span class="ledger-title">${escapeHtml(t("usage.token_by_model", {}, currentLang))}</span>
          </div>
          <div class="ledger-table-wrap">
            ${
              stats.by_model.length === 0
                ? `<div class="empty"><p class="big">${escapeHtml(t("usage.empty_usage", {}, currentLang))}</p><p>${escapeHtml(t("usage.empty_usage_hint", {}, currentLang))}</p></div>`
                : `<table class="ledger-table">
              <thead>
                <tr>
                  <th>${escapeHtml(t("usage.col_model", {}, currentLang))}</th>
                  <th class="num">${escapeHtml(t("usage.col_requests", {}, currentLang))}</th>
                  <th class="num">${escapeHtml(t("usage.col_total_tokens", {}, currentLang))}</th>
                </tr>
              </thead>
              <tbody>
                ${stats.by_model
                  .map((m) => {
                    const tokens = Number(m.total_tokens) || 0;
                    const fillPct = Math.max(2, Math.min(100, Math.round((tokens / maxModelTokens) * 100)));
                    return `
                  <tr>
                    <td><code>${escapeHtml(m.model)}</code></td>
                    <td class="num">${Number(m.count || 0).toLocaleString()}</td>
                    <td class="num">
                      <div class="ledger-tokens-cell">
                        <div class="sparkbar-track" title="${fillPct}% of top model usage"><div class="sparkbar-fill" style="width: ${fillPct}%;"></div></div>
                        <strong>${tokens.toLocaleString()}</strong>
                      </div>
                    </td>
                  </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>`
            }
          </div>
        </div>

        ${
          stats.by_account && stats.by_account.length > 0
            ? `<div class="ledger-card">
          <div class="ledger-header">
            <div class="ledger-header-left">
              <span class="duct-tape-tag">TOKEN BY ACCOUNT</span>
            </div>
            <span class="ledger-title">${escapeHtml(t("usage.token_by_account", {}, currentLang))}</span>
          </div>
          <div class="ledger-table-wrap">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>${escapeHtml(t("usage.col_account", {}, currentLang))}</th>
                  <th>${escapeHtml(t("usage.col_provider", {}, currentLang))}</th>
                  <th class="num">${escapeHtml(t("usage.col_requests", {}, currentLang))}</th>
                  <th class="num">${escapeHtml(t("usage.col_total_tokens", {}, currentLang))}</th>
                </tr>
              </thead>
              <tbody>
                ${stats.by_account
                  .map((a) => {
                    const tokens = Number(a.total_tokens) || 0;
                    const fillPct = Math.max(2, Math.min(100, Math.round((tokens / maxAccountTokens) * 100)));
                    return `
                  <tr>
                    <td><code>${escapeHtml(a.name || "direct")}</code></td>
                    <td><span class="pill">${escapeHtml(a.provider || "-")}</span></td>
                    <td class="num">${Number(a.count || 0).toLocaleString()}</td>
                    <td class="num">
                      <div class="ledger-tokens-cell">
                        <div class="sparkbar-track" title="${fillPct}% of top account usage"><div class="sparkbar-fill fill-acct" style="width: ${fillPct}%;"></div></div>
                        <strong>${tokens.toLocaleString()}</strong>
                      </div>
                    </td>
                  </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`
            : ""
        }
      </div>
    </div>
  `;

  return renderLayout({
    title: "Usage Analytics",
    activeTab: "usage",
    content,
    port,
    lang: currentLang,
    extraScripts: `<script>
    (function () {
      var body = document.getElementById("recent-body");
      var badge = document.getElementById("recent-count");
      if (!body || !badge) return;
      var seen = {};
      body.querySelectorAll(".recent-item").forEach(function (li, i) {
        seen[li.textContent + "|" + i] = true;
      });
      function esc(s) {
        return String(s == null ? "" : s)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;")
          .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      }
      function compact(n) {
        n = Number(n) || 0;
        if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
        if (n >= 1000) return (n / 1000).toFixed(1) + "K";
        return String(n);
      }
      function rel(ts) {
        var diff = Math.max(0, Date.now() - Number(ts || 0));
        var m = Math.floor(diff / 60000);
        if (m < 1) return "just now";
        if (m < 60) return m + "m ago";
        var h = Math.floor(m / 60);
        if (h < 24) return h + "h ago";
        return Math.floor(h / 24) + "d ago";
      }
      function key(r) {
        const label = r.fallback_from || r.combo_name || '';
        return [r.connection_name || '', label, r.model, r.input_tokens, r.output_tokens, r.timestamp].join("|");
      }
      function poll() {
        fetch("/api/usage/recent?limit=10", { cache: "no-store" })
          .then(function (res) { return res.ok ? res.json() : null; })
          .then(function (next) {
            if (!next || !Array.isArray(next.recent)) return;
            var items = next.recent;
            badge.textContent = String(items.length);
            if (items.length === 0) {
              body.innerHTML = '<p class="recent-empty">No requests yet</p>';
              return;
            }
            var html = items.map(function (r) {
              var fresh = !seen[key(r)];
              seen[key(r)] = true;
              var origin = r.fallback_from || r.combo_name ? (esc(r.fallback_from || r.combo_name) + ' \u2192 ') : '';
              return '<li class="recent-item' + (fresh ? ' recent-item-new' : '') + '">' +
                '<div class="recent-line">' +
                '<code class="recent-model">' + origin + esc(r.model) + '</code>' +
                '<span class="recent-when">' + esc(rel(r.timestamp)) + '</span>' +
                '</div>' +
                '<div class="recent-io">in ' + compact(r.input_tokens) + ' \u00b7 out ' + compact(r.output_tokens) +
                (Number(r.cache_read_tokens) > 0 ? ' \u00b7 cache ' + compact(r.cache_read_tokens) : '') + '</div>' +
                '</li>';
            }).join("");
            body.innerHTML = '<ul class="recent-list">' + html + '</ul>';
          })
          .catch(function () {});
      }
      var recentTimer = setInterval(function () { if (!document.hidden) poll(); }, 2000);
      var onRecentVisible = function () { if (!document.hidden) poll(); };
      document.addEventListener("visibilitychange", onRecentVisible);
      if (window.__zrSwapCleanups) {
        window.__zrSwapCleanups.push(function () {
          clearInterval(recentTimer);
          document.removeEventListener("visibilitychange", onRecentVisible);
        });
      }
    })();
    (function () {
      var combinedEl = document.getElementById("rtk-combined-saved");
      var subEl = document.getElementById("rtk-saved-sub");
      var badgeEl = document.getElementById("rtk-pct-badge");
      var summaryEl = document.getElementById("rtk-usage-summary");
      var cmdsEl = document.getElementById("rtk-top-commands");
      var topoRtkEl = document.getElementById("topo-rtk-compression");
      if (!combinedEl) return;
      fetch("/api/rtk/stats", { cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data) return;
          var cli = data.cli || {};
          var gw = data.gateway || {};
          var combined = Number(data.combinedSavedTokens || 0);
          combinedEl.textContent = combined.toLocaleString();
          subEl.textContent = "Gateway: " + Number(gw.savedTokens || 0).toLocaleString() + " tok \u00b7 CLI: " + Number(cli.savedTokens || 0).toLocaleString() + " tok";
          if (cli.available && Number(cli.savingsPct) > 0) {
            badgeEl.textContent = "-" + Number(cli.savingsPct).toFixed(1) + "% CLI";
            if (topoRtkEl) topoRtkEl.textContent = "RTK -" + Number(cli.savingsPct).toFixed(1) + "%";
          } else if (Number(gw.savedTokens || 0) > 0) {
            badgeEl.textContent = "GATEWAY";
            if (topoRtkEl) topoRtkEl.textContent = "RTK " + Number(gw.savedTokens).toLocaleString() + " TOK";
          }
          if (summaryEl) {
            summaryEl.textContent = cli.available
              ? "CLI rtk-ai/rtk: " + Number(cli.totalCommands || 0).toLocaleString() + " commands dipadatkan (" + Number(cli.savingsPct || 0).toFixed(1) + "% hemat, " + Number(cli.savedTokens || 0).toLocaleString() + " token). Gateway: " + Number(gw.savedTokens || 0).toLocaleString() + " token."
              : "CLI rtk-ai/rtk belum ada riwayat eksekusi lokal. Gateway Token Saver: " + Number(gw.savedTokens || 0).toLocaleString() + " token dihemat.";
          }
          if (cmdsEl && Array.isArray(cli.topCommands) && cli.topCommands.length > 0) {
            cmdsEl.innerHTML = cli.topCommands.slice(0, 6).map(function (c) {
              return '<span class="cargo-tag">' + String(c.command).replace(/</g, "&lt;") + " (" + Number(c.count) + "x, -" + Number(c.savedTokens).toLocaleString() + " tok)</span>";
            }).join("");
          }
        })
        .catch(function () {});
    })();
    </script>`,
  });
}
