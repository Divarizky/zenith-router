import { getPoolEgressIp } from "../../../services/proxyEgressProbe.js";
import { getProxyTokenUsage, DEFAULT_TOKEN_BUDGET } from "../../../services/proxyPools/tokenBudget.js";
import { escapeHtml } from "../../html.js";
import { icon } from "../../layout.js";

function fmtTestTime(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderEgressIpLine(pool, duplicateIds = new Set()) {
  const entry = getPoolEgressIp(pool.id);
  if (!entry) {
    return `<span style="color:var(--text-muted);">Exit IP: belum dicek</span>`;
  }
  if (!entry.ip) {
    return `<span style="color:var(--danger);">Exit IP: gagal dicek${entry.error ? ` &middot; ${escapeHtml(String(entry.error))}` : ""}</span>`;
  }
  const stale = entry.stale
    ? ` <span class="pill pill-warning" title="Config proxy atau probe berubah, atau hasil sudah lewat TTL">kedaluwarsa</span>`
    : "";
  const dup = !entry.stale && duplicateIds.has(Number(pool.id))
    ? ` <span class="pill pill-warning" title="Pool lain memakai IP keluar yang sama. Ini diagnosis, bukan blokir.">IP duplikat</span>`
    : "";
  return `Exit IP: <code>${escapeHtml(entry.ip)}</code> &middot; dicek ${fmtTestTime(entry.checkedAt)}${stale}${dup}`;
}

function renderProxyRow(pool, noAuthRotatingProviders = [], duplicateIds = new Set(), index = 0) {
  const health = pool.health || { state: pool.healthState || "unknown", stale: Boolean(pool.healthStale) };
  const healthState = health.state;
  const isOk = healthState === "ok";
  const hasTested = Boolean(pool.last_test_at);
  const serialNo = `#${String(index + 1).padStart(2, "0")}`;

  const testBadge =
    healthState === "ok"
      ? `<span class="pill pill-success" data-proxy-health="${pool.id}" data-health-state="ok" title="Tes terakhir segar dan sukses"><span class="dot"></span>ok</span>`
      : healthState === "error"
        ? `<span class="pill pill-warning" data-proxy-health="${pool.id}" data-health-state="error" title="Tes terakhir segar dan gagal"><span class="dot"></span>error</span>`
        : healthState === "stale"
          ? `<span class="pill pill-warning" data-proxy-health="${pool.id}" data-health-state="stale" title="Hasil tes kedaluwarsa (melewati TTL), perlu dites ulang"><span class="dot"></span>stale (Kedaluwarsa)</span>`
          : `<span class="pill" data-proxy-health="${pool.id}" data-health-state="unknown" title="Belum pernah dites"><span class="dot"></span>unknown (Belum dites)</span>`;

  const activeBadge = pool.is_active
    ? `<span class="pill pill-success">active</span>`
    : `<span class="pill">inactive</span>`;

  const boundBadge = `<span class="pill ${pool.accountCount > 0 ? "pill-info" : ""}">${pool.accountCount} bound (${pool.accountCount} akun)</span>`;
  const nowMs = Date.now();
  const exhaustedState = pool.exhaustedState;
  const remainingSec = exhaustedState && exhaustedState.until > nowMs
    ? Math.max(1, Math.ceil((exhaustedState.until - nowMs) / 1000))
    : 0;
  const exhaustedBadge =
    remainingSec > 0
      ? `<span class="pill pill-warning" data-proxy-exhausted="${pool.id}" data-until="${exhaustedState.until}" title="Kuota OpenCode cooldown dibuat ${fmtTestTime(exhaustedState.at)} WIB">kuota cooldown (${remainingSec}s &middot; sampai ${fmtTestTime(exhaustedState.until)} WIB &middot; ${escapeHtml(exhaustedState.source === "retry-after" ? "Retry-After" : exhaustedState.source === "warp-cooldown" ? "cooldown 45s" : "reset UTC")})</span>`
      : `<span class="pill pill-warning" data-proxy-exhausted="${pool.id}" style="display:none;"></span>`;
  const warpReadiness = pool.warpReadiness;
  const isWarpCard = /^warp-node-\d+$/i.test(String(pool.name || ""));
  const warpState = warpReadiness?.state || "unknown";
  const warpPillClass = warpState === "ready"
    ? "pill-success"
    : warpState === "recovering"
      ? "pill-accent"
      : warpState === "degraded"
        ? "pill-warning"
        : "";
  const warpTitle = warpState === "degraded" && warpReadiness?.lastError
    ? `WARP degraded: ${warpReadiness.lastError}`
    : "Status koneksi node WARP secara real-time";
  const warpErrorSuffix = warpState === "degraded" && warpReadiness?.lastError
    ? ` &middot; ${escapeHtml(String(warpReadiness.lastError))}`
    : "";
  const warpPrefixSuffix = warpReadiness?.ipv6Prefix64
    ? ` &middot; <code>${escapeHtml(String(warpReadiness.ipv6Prefix64))}</code>`
    : "";
  const warpReadinessBadge = isWarpCard && warpReadiness
    ? `<span class="pill ${warpPillClass}" data-proxy-warp="${pool.id}" title="${escapeHtml(warpTitle)}">WARP: ${escapeHtml(warpState)}${warpErrorSuffix}${warpPrefixSuffix}</span>`
    : "";
  const kindBadge =
    pool.kind === "gateway"
      ? `<span class="pill pill-info" title="Rotating Gateway">gateway &times;${Number(pool.retry_budget) || 1}</span>`
      : "";

  const noAuthBoundBadge = (pool.boundAccounts || []).some((a) => a.isNoAuth)
    ? `<span class="pill pill-accent" title="Memiliki akun terikat dari provider noAuth (publik)"><span class="dot dot-success"></span>noAuth bound</span>`
    : "";
  const noAuthRotatingBadge = pool.is_active && noAuthRotatingProviders.length > 0
    ? `<span class="pill pill-accent" title="Melayani rotasi provider noAuth: ${escapeHtml(noAuthRotatingProviders.map((p) => p.name || p.id).join(', '))}"><span class="dot dot-success"></span>noAuth rotasi</span>`
    : "";

  // Nilai masuk atribut onclick: JSON.stringify menjaga literal JS tetap utuh
  // (quote, backslash, newline), escapeHtml hanya untuk konteks atribut HTML.
  const nameJson = escapeHtml(JSON.stringify(pool.name));
  const urlJson = escapeHtml(JSON.stringify(pool.maskedUrl));
  const kindJson = escapeHtml(JSON.stringify(pool.kind || "single"));
  const budgetJson = Number(pool.retry_budget) || 1;
  const rotateUrlJson = escapeHtml(JSON.stringify(pool.rotate_url || ""));
  const maskedCredJson = escapeHtml(JSON.stringify(pool.hasRotateToken ? "****" : ""));
  const boundIdsJson = JSON.stringify(pool.boundAccountIds || []);

  const testDetail =
    healthState === "stale"
      ? `Last tested: ${fmtTestTime(pool.last_test_at)}${
          pool.last_test_ms != null ? ` &middot; ${pool.last_test_ms} ms` : ""
        } &middot; <span style="color:var(--warning, var(--text-muted));">stale (kedaluwarsa, perlu dites ulang)</span>`
      : hasTested
        ? `Last tested: ${fmtTestTime(pool.last_test_at)}${
            pool.last_test_ms != null ? ` &middot; ${pool.last_test_ms} ms` : ""
          }${
            !isOk && pool.last_test_error
              ? ` &middot; <span style="color:var(--danger);">${escapeHtml(String(pool.last_test_error))}</span>`
              : ""
          }`
        : "Last tested: Never (Belum dites)";

  const boundChips =
    pool.boundAccounts && pool.boundAccounts.length > 0
      ? (() => {
          const maxChips = 6;
          const visible = pool.boundAccounts.slice(0, maxChips);
          const remaining = pool.boundAccounts.length - maxChips;
          const chips = visible
            .map(
              (acc) => {
                const noAuthTag = acc.isNoAuth
                  ? ` <span class="pill pill-xs pill-accent" style="font-size:0.6rem; padding:0.05rem 0.25rem; margin-left:0.2rem;">noAuth</span>`
                  : "";
                return `<span class="proxy-sticker-chip" title="${escapeHtml(acc.provider)}: ${escapeHtml(acc.name)}${acc.isNoAuth ? " (noAuth)" : ""}"><strong class="proxy-sticker-provider">${escapeHtml(acc.provider)}:</strong> <span class="proxy-sticker-name">${escapeHtml(acc.name)}</span>${noAuthTag}</span>`;
              }
            )
            .join("");
          const more =
            remaining > 0
              ? `<span class="proxy-sticker-more" title="${escapeHtml(pool.boundAccounts.slice(maxChips).map((a) => `${a.provider}: ${a.name}`).join(", "))}">+${remaining} lainnya</span>`
              : "";
          return `
            <div class="proxy-bound-chips-wrap">
              ${chips}
              ${more}
            </div>`;
        })()
      : `<div class="proxy-bound-empty"><span class="proxy-bound-empty-dash">&mdash;</span> <span>0 akun terikat</span></div>`;

  const tokenUsage = getProxyTokenUsage(pool);
  const usedTokens = Number(tokenUsage?.total_tokens) || 0;
  const budgetTokens = Number(DEFAULT_TOKEN_BUDGET) || 250_000;
  const overBudget = usedTokens >= budgetTokens;
  const fmtTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));
  const tokenBudgetBadge = `<span class="pill ${overBudget ? "pill-warning" : usedTokens > 0 ? "pill-info" : ""}" data-proxy-token-budget="${pool.id}" title="Pemakaian token 1 jam terakhir: ${usedTokens.toLocaleString("en-US")} / ${budgetTokens.toLocaleString("en-US")} (${Number(tokenUsage?.request_count) || 0} req)">${fmtTok(usedTokens)} / ${fmtTok(budgetTokens)} tok</span>`;

  const modeBadgesList = [kindBadge, warpReadinessBadge, tokenBudgetBadge, noAuthRotatingBadge, exhaustedBadge].filter(Boolean);
  const modeBadgesHtml = modeBadgesList.length > 0 ? `<div class="proxy-mode-badges">${modeBadgesList.join(" ")}</div>` : "";

  return `
    <div class="proxy-card-editorial proxy-row ${pool.is_active ? "is-active" : ""}" id="proxy-row-${pool.id}" data-bound-ids="${escapeHtml(boundIdsJson)}">
      <div class="proxy-card-header">
        <div class="proxy-card-header-left">
          <input
            type="checkbox"
            name="ids"
            value="${pool.id}"
            data-select-group="proxies"
            form="proxy-bulk-form"
            autocomplete="off"
            class="proxy-checkbox"
            aria-label="Pilih ${escapeHtml(pool.name)}"
          />
          <span class="editorial-label">[PROXY POOL #${String(pool.id).padStart(2, "0")}]</span>
          <span class="proxy-serial-badge">${serialNo}</span>
        </div>
        <div class="proxy-card-header-right">
          ${activeBadge}
          ${testBadge}
        </div>
      </div>

      <div class="proxy-card-body">
        <div class="proxy-title-line">
          <span class="proxy-name">${escapeHtml(pool.name)}</span>
          ${modeBadgesHtml}
        </div>
        <div class="proxy-endpoint-container proxy-url-line">
          <span class="proxy-endpoint-proto">HTTP</span>
          <div class="proxy-endpoint-address">
            <code>${escapeHtml(pool.maskedUrl)}</code>
          </div>
        </div>

        <div class="proxy-telemetry-ledger proxy-meta-line">
          <div class="proxy-ledger-cell proxy-ledger-exit-ip">
            <span class="proxy-ledger-label">TELEMETRI EXIT IP</span>
            <div class="proxy-ledger-val" data-proxy-egress="${pool.id}">
              ${renderEgressIpLine(pool, duplicateIds)}
            </div>
          </div>
          <div class="proxy-ledger-cell proxy-ledger-last-test">
            <span class="proxy-ledger-label">STATUS UJI TERAKHIR</span>
            <div class="proxy-ledger-val" data-proxy-test="${pool.id}">
              ${testDetail}
            </div>
          </div>
        </div>

        <div class="proxy-bound-section">
          <div class="proxy-bound-header">
            <div class="proxy-bound-title-wrap">
              <span class="proxy-micro-label">AKUN TERIKAT (${pool.accountCount} akun) &middot; ${pool.accountCount} bound</span>
              <span class="proxy-bound-tag-label" style="display:none;">Bound accounts:</span>
            </div>
            ${noAuthBoundBadge}
          </div>
          <div class="proxy-bound-content">
            ${boundChips}
          </div>
        </div>
      </div>

      <div class="proxy-card-footer proxy-actions">
        <div class="proxy-actions-left">
          <form action="/dashboard/proxies/toggle" method="POST" style="margin: 0;">
            <input type="hidden" name="id" value="${pool.id}" />
            <button
              type="submit"
              class="btn btn-sm ${pool.is_active ? "btn-secondary" : "btn-ghost"}"
              title="${pool.is_active ? "Nonaktifkan proxy" : "Aktifkan proxy"}"
            >${pool.is_active ? "Disable" : "Enable"}</button>
          </form>
          <form action="/dashboard/proxies/probe-ip" method="POST" style="margin: 0;">
            <input type="hidden" name="id" value="${pool.id}" />
            <button type="submit" class="btn btn-sm btn-ghost" title="Cek IP keluar lewat transport proxy ini">Cek IP</button>
          </form>
        </div>
        <div class="proxy-actions-right">
          <form action="/dashboard/proxies/test" method="POST" style="margin: 0;">
            <input type="hidden" name="id" value="${pool.id}" />
            <button type="submit" class="btn btn-sm btn-icon" title="Tes proxy">
              ${icon("science", 15)}
            </button>
          </form>
          <button
            type="button"
            class="btn btn-sm btn-icon"
            title="Ubah proxy"
            onclick="openEditModal(${pool.id}, ${nameJson}, ${urlJson}, ${pool.is_active ? 1 : 0}, ${kindJson}, ${budgetJson}, ${rotateUrlJson}, ${maskedCredJson}, ${boundIdsJson})"
          >
            ${icon("edit", 15)}
          </button>
          <form action="/dashboard/proxies/delete" method="POST" data-confirm="Hapus proxy ini dari daftar?" style="margin: 0;">
            <input type="hidden" name="id" value="${pool.id}" />
            <button type="submit" class="btn btn-sm btn-icon btn-danger" title="Hapus proxy">
              ${icon("trash", 15)}
            </button>
          </form>
        </div>
      </div>
    </div>`;
}

export { renderProxyRow };
