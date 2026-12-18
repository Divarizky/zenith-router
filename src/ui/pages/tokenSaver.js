import { getTokenSaverSettings, getSetting, setSetting } from "../../services/settings.js";
import { getUsageStats } from "../../services/usage.js";
import { ensureRtkCliInstalled } from "../../services/rtkCli.js";
import { renderLayout, icon } from "../layout.js";
import { escapeHtml } from "../html.js";
import { t, DEFAULT_LANGUAGE } from "../i18n/index.js";

const TOKEN_SAVER_CSS = `
  .ts-hero-strip {
    background: var(--surface);
    border: 2px solid var(--line);
    box-shadow: 4px 4px 0 var(--shadow-ink);
    margin-bottom: var(--space-5);
  }
  .ts-hero-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.65rem 1rem;
    background: var(--surface-2);
    border-bottom: 2px solid var(--line);
    flex-wrap: wrap;
  }
  .ts-hero-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
  }
  .ts-stat-cell {
    padding: 1rem;
    border-right: 2px solid var(--line);
    border-bottom: 2px solid var(--line);
  }
  .ts-stat-cell:last-child { border-right: none; }
  .ts-stat-label {
    font-size: var(--text-xs);
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .ts-stat-val {
    font-size: 1.5rem;
    font-weight: 900;
    margin: 0.35rem 0 0.2rem;
    font-variant-numeric: tabular-nums;
  }
  .ts-stat-sub {
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  .ts-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
    padding: 0.85rem 1rem;
    background: var(--surface-2);
    border: 2px solid var(--line);
    box-shadow: 3px 3px 0 var(--shadow-ink);
    margin-bottom: 1rem;
  }
  .ts-btn-group {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .ts-harness-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
    gap: 0.9rem;
    margin-bottom: 1rem;
  }
  .ts-toggle-all {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: var(--text-xs);
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
    cursor: pointer;
    flex-shrink: 0;
  }
  .ts-toggle-all input[type="checkbox"] {
    width: auto;
    margin: 0;
    flex-shrink: 0;
  }
  .harness-card {
    display: flex;
    flex-direction: column;
    border: 2px solid var(--line);
    border-radius: 0;
    background: var(--surface);
    box-shadow: 4px 4px 0 var(--shadow-ink);
    cursor: pointer;
    transition: transform 0.12s, box-shadow 0.12s;
    overflow: hidden;
  }
  .harness-card:hover {
    transform: translate(-2px, -2px);
    box-shadow: 6px 6px 0 var(--shadow-ink);
  }
  .harness-card.is-detected {
    box-shadow: inset 4px 0 0 #047857, 4px 4px 0 var(--shadow-ink);
  }
  [data-theme="dark"] .harness-card.is-detected {
    box-shadow: inset 4px 0 0 #6ee7b7, 4px 4px 0 var(--shadow-ink);
  }
  .harness-card.is-missing {
    opacity: 0.65;
  }
  .harness-card-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 40px;
    padding: 0.45rem 0.75rem;
    background: var(--surface-2);
    border-bottom: 2px solid var(--line);
  }
  .harness-card-title {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    flex: 1;
    font-weight: 800;
    font-size: 0.82rem;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .harness-card-title input[type="checkbox"] {
    width: auto;
    margin: 0;
    flex-shrink: 0;
  }
  .harness-card-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .harness-card-body {
    padding: 0.7rem 0.75rem;
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.4rem;
    font-size: var(--text-xs);
  }
  .harness-cmd {
    display: block;
    padding: 0.35rem 0.5rem;
    background: var(--surface-2);
    border: 1px solid var(--line);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .harness-reason {
    margin-top: auto;
    color: var(--text-muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .harness-badge {
    display: inline-block;
    flex-shrink: 0;
    padding: 0.12rem 0.4rem;
    font-size: 10px;
    font-weight: 900;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    border: 1.5px solid var(--line);
    text-transform: uppercase;
  }
  .harness-badge.is-new { background: #ccff00; color: #09090b; }
  .harness-badge.is-synced { background: #6ee7b7; color: #09090b; }
  .harness-badge.is-detected { background: #7dd3fc; color: #09090b; }
  .harness-badge.is-missing { background: var(--surface); color: var(--text-muted); }

  .ts-log-shell {
    border: 2px solid var(--line);
    background: var(--surface);
    box-shadow: 4px 4px 0 var(--shadow-ink);
    margin-top: 1rem;
  }
  .ts-log-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.45rem 0.75rem;
    background: var(--surface-2);
    border-bottom: 2px solid var(--line);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: var(--text-xs);
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .ts-log-body {
    margin: 0;
    padding: 0.85rem;
    background: var(--bg);
    color: var(--text);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 300px;
    overflow-y: auto;
  }
  .ts-top-cmds {
    display: flex;
    gap: 0.45rem;
    flex-wrap: wrap;
    padding: 0.65rem 1rem;
    border-top: 2px solid var(--line);
    background: var(--surface-2);
  }
  .ts-live-list {
    max-height: 340px;
    overflow-y: auto;
    background: var(--bg);
  }
  .ts-live-row {
    display: grid;
    grid-template-columns: 74px 72px 115px minmax(0, 1fr);
    align-items: center;
    gap: 0.6rem;
    padding: 0.48rem 0.75rem;
    border-bottom: 1px solid var(--border-subtle, var(--line));
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
  }
  .ts-live-row:last-child { border-bottom: none; }
  .ts-live-row.is-saved { border-left: 4px solid #047857; }
  [data-theme="dark"] .ts-live-row.is-saved { border-left: 4px solid #6ee7b7; }
  .ts-live-time { color: var(--text-muted); white-space: nowrap; }
  .ts-live-src {
    display: inline-block;
    text-align: center;
    padding: 0.1rem 0.35rem;
    font-size: 10px;
    font-weight: 900;
    border: 1.5px solid var(--line);
    text-transform: uppercase;
    background: var(--surface-2);
  }
  .ts-live-src.is-cli { background: #7dd3fc; color: #09090b; }
  .ts-live-src.is-gw { background: #fde68a; color: #09090b; }
  .ts-live-save {
    display: inline-block;
    text-align: center;
    padding: 0.1rem 0.4rem;
    font-size: 11px;
    font-weight: 800;
    border: 1.5px solid var(--line);
    background: var(--surface-2);
    white-space: nowrap;
  }
  .ts-live-save.is-pos { background: #6ee7b7; color: #09090b; }
  .ts-live-cmd {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 700px) {
    .ts-live-row { grid-template-columns: 64px 58px auto; }
    .ts-live-cmd { grid-column: 1 / -1; }
  }
`;

export function renderTokenSaverPage(port = 20120, query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const tsSettings = getTokenSaverSettings();
  const isRtkEnabled = tsSettings.token_saver_rtk !== "false";
  const isCavemanEnabled = tsSettings.token_saver_caveman === "true";
  const usageStats = getUsageStats({ days: 30 });
  const gwSavedTokens = Number(usageStats.summary?.total_saved_tokens || 0);
  const gwSavedChars = Number(usageStats.summary?.total_saved_chars || 0);
  const isSaved = query.saved === "1" || query.saved === "true";

  const content = `
    <style>${TOKEN_SAVER_CSS}</style>
    ${isSaved ? `<div class="notice notice-ok"><span>Pengaturan Token Saver berhasil disimpan.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>` : ""}

    <div class="ts-hero-strip">
      <div class="ts-hero-head">
        <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;">
          <span class="duct-tape" style="margin:0;">TOKEN KILLER // 30D</span>
          <strong style="text-transform:uppercase;letter-spacing:0.04em;font-size:0.85rem;">Combined Compression Telemetry</strong>
        </div>
        <span class="cargo-tag" id="rtk-pct-badge">LOADING CLI...</span>
      </div>
      <div class="ts-hero-grid">
        <div class="ts-stat-cell">
          <div class="ts-stat-label"><span>Total Tokens Saved</span></div>
          <div class="ts-stat-val" id="rtk-combined-saved">${gwSavedTokens.toLocaleString()}</div>
          <div class="ts-stat-sub" id="rtk-saved-sub">Gateway + RTK CLI</div>
        </div>
        <div class="ts-stat-cell">
          <div class="ts-stat-label"><span>Gateway RTK (In-Process)</span></div>
          <div class="ts-stat-val">${gwSavedTokens.toLocaleString()}</div>
          <div class="ts-stat-sub">${gwSavedChars.toLocaleString()} chars condensed</div>
        </div>
        <div class="ts-stat-cell">
          <div class="ts-stat-label"><span>RTK CLI (rtk-ai/rtk)</span></div>
          <div class="ts-stat-val" id="rtk-cli-saved">0</div>
          <div class="ts-stat-sub" id="rtk-cli-commands">0 commands compressed</div>
        </div>
      </div>
      <div class="ts-top-cmds" id="rtk-top-commands" style="display:none;"></div>
    </div>

    <form action="/dashboard/token-saver" method="POST" class="card">
      <input type="hidden" name="token_saver_section" value="true" />
      <div class="card-head">
        <h3>${icon("bolt", 16)} ${escapeHtml(t("token_saver.title", {}, currentLang))}</h3>
        <button type="submit" class="btn btn-primary btn-sm">Simpan Pengaturan</button>
      </div>
      <p class="hint" style="margin-bottom:1rem;">${escapeHtml(t("token_saver.subtitle", {}, currentLang))}</p>

      <div class="setting-row">
        <div class="setting-info">
          <strong>${escapeHtml(t("token_saver.rtk_label", {}, currentLang))}</strong>
          <p class="hint">${escapeHtml(t("token_saver.rtk_hint", {}, currentLang))} Mengaktifkan RTK dari off ke on juga memasang binary <code>rtk-ai/rtk</code> otomatis.</p>
        </div>
        <div class="setting-action">
          <label class="switch" aria-label="RTK">
            <input type="hidden" name="token_saver_rtk" value="false" />
            <input type="checkbox" name="token_saver_rtk" value="true" ${isRtkEnabled ? "checked" : ""} />
            <span class="slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <strong>${escapeHtml(t("token_saver.caveman_label", {}, currentLang))}</strong>
          <p class="hint">${escapeHtml(t("token_saver.caveman_hint", {}, currentLang))}</p>
        </div>
        <div class="setting-action">
          <label class="switch" aria-label="Caveman">
            <input type="hidden" name="token_saver_caveman" value="false" />
            <input type="checkbox" name="token_saver_caveman" value="true" ${isCavemanEnabled ? "checked" : ""} />
            <span class="slider"></span>
          </label>
        </div>
      </div>
    </form>

    <div class="card" id="rtk-cli-panel">
      <div class="card-head">
        <h3>RTK CLI &amp; Multi-Harness Sync</h3>
        <div class="ts-btn-group">
          <label class="ts-toggle-all">
            <input type="checkbox" id="rtk-show-all-harnesses" />
            <span>Tampilkan semua harness</span>
          </label>
        </div>
      </div>

      <div class="ts-toolbar">
        <div>
          <strong style="font-size:var(--text-sm);text-transform:uppercase;">Status Binary &amp; Harness</strong>
          <p class="hint" id="rtk-cli-status-text" style="margin:2px 0 0;">Memeriksa status rtk-ai/rtk...</p>
        </div>
        <div class="ts-btn-group">
          <button type="button" class="btn btn-sm" id="rtk-btn-install">Install / Cek CLI</button>
          <button type="button" class="btn btn-sm" id="rtk-btn-refresh">Scan Harness</button>
          <button type="button" class="btn btn-sm" id="rtk-btn-preview">Preview Init</button>
          <button type="button" class="btn btn-primary btn-sm" id="rtk-btn-sync">Sync Terpilih</button>
        </div>
      </div>

      <div id="rtk-harness-list" class="ts-harness-grid"></div>

      <div class="ts-log-shell" id="rtk-log-shell" style="display:none;">
        <div class="ts-log-header">
          <span id="rtk-log-title">STDOUT // RTK CLI OUTPUT</span>
          <button type="button" class="btn btn-sm" id="rtk-btn-clear-log" style="padding:2px 8px;font-size:11px;">Clear</button>
        </div>
        <pre id="rtk-preview-box" class="ts-log-body"></pre>
      </div>
    </div>

    <div class="card" id="rtk-live-usage-card">
      <div class="card-head">
        <h3>Live RTK Usage Log</h3>
        <div class="ts-btn-group">
          <select id="rtk-live-source" class="input-select" style="padding:4px 8px;font-size:12px;">
            <option value="all">ALL (CLI + GATEWAY)</option>
            <option value="cli">CLI ONLY</option>
            <option value="gateway">GATEWAY ONLY</option>
          </select>
          <button type="button" class="btn btn-sm" id="rtk-live-toggle">Pause</button>
          <button type="button" class="btn btn-sm" id="rtk-live-refresh">Refresh</button>
        </div>
      </div>
      <div class="ts-log-shell" style="margin-top:0;">
        <div class="ts-log-header">
          <span>STREAM // LIVE RTK SAVINGS</span>
          <span class="harness-badge is-synced" id="rtk-live-badge">LIVE</span>
        </div>
        <div id="rtk-live-list" class="ts-live-list">
          <div style="padding:1rem;color:var(--text-muted);font-family:monospace;font-size:12px;">Memuat live log penggunaan RTK...</div>
        </div>
      </div>
    </div>

    <script>
      (function () {
        var statusEl = document.getElementById("rtk-cli-status-text");
        var listEl = document.getElementById("rtk-harness-list");
        var logShell = document.getElementById("rtk-log-shell");
        var logTitle = document.getElementById("rtk-log-title");
        var previewEl = document.getElementById("rtk-preview-box");
        var btnInstall = document.getElementById("rtk-btn-install");
        var btnRefresh = document.getElementById("rtk-btn-refresh");
        var btnPreview = document.getElementById("rtk-btn-preview");
        var btnSync = document.getElementById("rtk-btn-sync");
        var btnClearLog = document.getElementById("rtk-btn-clear-log");
        var showAllEl = document.getElementById("rtk-show-all-harnesses");
        if (!statusEl || !listEl) return;

        var pollTimer = null;
        var lastStatus = null;

        function esc(s) {
          return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        }
        function selectedAgents() {
          return Array.from(listEl.querySelectorAll('input[type="checkbox"]:checked')).map(function (el) { return el.value; });
        }
        function showLog(title, text) {
          if (logShell) logShell.style.display = "block";
          if (logTitle && title) logTitle.textContent = title;
          if (previewEl) {
            previewEl.style.display = "block";
            previewEl.textContent = text;
          }
        }
        function renderHarnesses(data) {
          var harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
          var showAll = Boolean(showAllEl && showAllEl.checked);
          var filtered = showAll ? harnesses : harnesses.filter(function (h) { return h.detected || h.synced; });
          if (filtered.length === 0) filtered = harnesses.slice(0, 6);
          var sorted = filtered.slice().sort(function (a, b) {
            if (a.isNew !== b.isNew) return Number(b.isNew) - Number(a.isNew);
            return Number(b.detected) - Number(a.detected);
          });
          listEl.innerHTML = sorted.map(function (h) {
            var checked = h.detected ? "checked" : "";
            var cardCls = h.detected ? "harness-card is-detected" : "harness-card is-missing";
            var badge = h.isNew
              ? '<span class="harness-badge is-new">NEW</span>'
              : h.synced
                ? '<span class="harness-badge is-synced">SYNCED</span>'
                : h.detected
                  ? '<span class="harness-badge is-detected">DETECTED</span>'
                  : '<span class="harness-badge is-missing">NOT FOUND</span>';
            var reason = h.reason ? '<div class="harness-reason" title="' + esc(h.reason) + '">' + esc(h.reason) + '</div>' : '';
            return '<label class="' + cardCls + '">' +
              '<div class="harness-card-strip">' +
                '<span class="harness-card-title" title="' + esc(h.name) + '"><input type="checkbox" value="' + esc(h.id) + '" ' + checked + ' /><span class="harness-card-name">' + esc(h.name) + '</span></span>' +
                badge +
              '</div>' +
              '<div class="harness-card-body">' +
                '<div><strong>Mode:</strong> ' + esc(h.integration) + '</div>' +
                '<code class="harness-cmd" title="' + esc(h.initCommand) + '">' + esc(h.initCommand) + '</code>' +
                reason +
              '</div>' +
            '</label>';
          }).join("");
        }
        function renderStatus(data) {
          lastStatus = data;
          var st = data.installState || {};
          if (st.status === "installing") {
            statusEl.textContent = "OS: " + data.platform + " | Menginstall rtk-ai/rtk: " + (st.message || "berjalan...");
            if (!pollTimer) pollTimer = setTimeout(function () { pollTimer = null; loadStatus(); }, 2500);
          } else if (data.installed) {
            var newInfo = data.newHarnessCount > 0 ? " | " + data.newHarnessCount + " harness baru terdeteksi!" : "";
            statusEl.textContent = "OS: " + data.platform + " | Terpasang: " + (data.version || data.binaryPath) + newInfo;
          } else if (st.status === "error") {
            statusEl.textContent = "OS: " + data.platform + " | Gagal install: " + (st.error || st.message);
          } else {
            statusEl.textContent = "OS: " + data.platform + " | rtk-ai/rtk belum terpasang (klik Install / Cek CLI atau aktifkan toggle RTK).";
          }
          renderHarnesses(data);
        }

        async function loadStatus() {
          try {
            var res = await fetch("/api/rtk/status");
            var data = await res.json();
            renderStatus(data);
            return data;
          } catch (err) {
            statusEl.textContent = "Gagal memuat status RTK: " + err.message;
            return null;
          }
        }
        async function loadStats() {
          try {
            var res = await fetch("/api/rtk/stats");
            if (!res.ok) return;
            var data = await res.json();
            var cli = data.cli || {};
            var gw = data.gateway || {};
            var combinedEl = document.getElementById("rtk-combined-saved");
            var subEl = document.getElementById("rtk-saved-sub");
            var badgeEl = document.getElementById("rtk-pct-badge");
            var cliSavedEl = document.getElementById("rtk-cli-saved");
            var cliCmdsEl = document.getElementById("rtk-cli-commands");
            var topCmdsEl = document.getElementById("rtk-top-commands");
            if (combinedEl) combinedEl.textContent = Number(data.combinedSavedTokens || 0).toLocaleString();
            if (subEl) subEl.textContent = "Gateway: " + Number(gw.savedTokens || 0).toLocaleString() + " · CLI: " + Number(cli.savedTokens || 0).toLocaleString();
            if (cliSavedEl) cliSavedEl.textContent = Number(cli.savedTokens || 0).toLocaleString();
            if (cliCmdsEl) cliCmdsEl.textContent = Number(cli.totalCommands || 0).toLocaleString() + " commands compressed";
            if (badgeEl) {
              badgeEl.textContent = cli.available && Number(cli.savingsPct) > 0
                ? "-" + Number(cli.savingsPct).toFixed(1) + "% CLI"
                : "GATEWAY ONLY";
            }
            if (topCmdsEl && Array.isArray(cli.topCommands) && cli.topCommands.length > 0) {
              topCmdsEl.style.display = "flex";
              topCmdsEl.innerHTML = cli.topCommands.slice(0, 6).map(function (c) {
                return '<span class="cargo-tag">' + esc(c.command) + " (" + Number(c.count) + "x, -" + Number(c.savedTokens).toLocaleString() + " tok)</span>";
              }).join("");
            }
          } catch {}
        }

        if (showAllEl) showAllEl.addEventListener("change", function () { if (lastStatus) renderHarnesses(lastStatus); });
        if (btnClearLog) btnClearLog.addEventListener("click", function () { if (logShell) logShell.style.display = "none"; });
        if (btnRefresh) btnRefresh.addEventListener("click", async function () {
          btnRefresh.disabled = true;
          showLog("STDOUT // SCAN HARNESS", "Memindai harness yang terpasang di device...");
          try {
            var data = await loadStatus();
            if (!data) {
              showLog("STDERR // SCAN HARNESS", "Gagal memindai harness.");
              return;
            }
            var detected = (data.harnesses || []).filter(function (h) { return h.detected; });
            var synced = detected.filter(function (h) { return h.synced; });
            var fresh = detected.filter(function (h) { return h.isNew; });
            var lines = [
              "Scan selesai (" + data.platform + ").",
              "Terdeteksi: " + detected.length + " harness | Synced: " + synced.length + " | Baru (NEW): " + fresh.length,
            ];
            if (detected.length > 0) {
              lines.push("");
              detected.forEach(function (h) {
                var tag = h.isNew ? "[NEW]" : (h.synced ? "[SYNCED]" : "[DETECTED]");
                lines.push(tag + " " + h.name + (h.reason ? " (" + h.reason + ")" : ""));
              });
            }
            showLog("STDOUT // HARNESS SCAN (" + detected.length + " TERDETEKSI)", lines.join("\\n"));
          } finally {
            btnRefresh.disabled = false;
          }
        });
        if (btnInstall) btnInstall.addEventListener("click", async function () {
          btnInstall.disabled = true;
          showLog("STDOUT // CLI CHECK & INSTALL", "Memeriksa / memasang binary rtk-ai/rtk...");
          try {
            var res = await fetch("/api/rtk/install", { method: "POST" });
            var data = await res.json();
            if (data.status) renderStatus(data.status);
            else await loadStatus();
            var st = data.installState || (data.status && data.status.installState) || {};
            var s = data.status || {};
            if (st.status === "error") {
              showLog("STDERR // CLI INSTALL GAGAL", st.error || st.message || "Instalasi gagal.");
            } else if (s.installed) {
              showLog(
                "STDOUT // CLI READY",
                "Status: Terpasang\\nVersi: " + (s.version || "-") + "\\nBinary: " + (s.binaryPath || "-") + (st.method ? "\\nMetode: " + st.method : "")
              );
            } else {
              showLog("STDOUT // CLI STATUS", st.message || "Instalasi berjalan di background...");
            }
          } catch (err) {
            showLog("STDERR // CLI CHECK ERROR", err.message);
          } finally {
            btnInstall.disabled = false;
          }
        });
        if (btnPreview) btnPreview.addEventListener("click", async function () {
          var agents = selectedAgents();
          showLog("STDOUT // DRY-RUN PREVIEW", "Menjalankan preview (--dry-run)...");
          try {
            var res = await fetch("/api/rtk/preview", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ agents: agents }),
            });
            var data = await res.json();
            if (!data.previews || data.previews.length === 0) {
              showLog("STDOUT // DRY-RUN PREVIEW", "Tidak ada harness terpilih untuk di-preview.");
              return;
            }
            showLog(
              "STDOUT // DRY-RUN PREVIEW (" + data.previews.length + " HARNESS)",
              data.previews.map(function (p) { return "[" + p.name + "] $ " + p.command + "\\n" + p.output; }).join("\\n\\n---\\n\\n")
            );
          } catch (err) {
            showLog("STDERR // PREVIEW ERROR", "Preview gagal: " + err.message);
          }
        });
        if (btnSync) btnSync.addEventListener("click", async function () {
          var agents = selectedAgents();
          if (agents.length === 0) {
            showLog("STDERR // SYNC", "Pilih minimal satu harness untuk di-sync.");
            return;
          }
          btnSync.disabled = true;
          showLog("STDOUT // SYNCING HARNESS", "Menjalankan rtk init untuk " + agents.join(", ") + "...");
          try {
            var res = await fetch("/api/rtk/sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ agents: agents }),
            });
            var data = await res.json();
            if (data.error) {
              showLog("STDERR // SYNC FAILED", "Sync gagal: " + data.error);
            } else {
              showLog(
                "STDOUT // SYNC COMPLETE",
                (data.results || []).map(function (r) { return "[" + (r.ok ? "OK" : "ERR") + "] " + r.name + " ($ " + r.command + ")\\n" + r.output; }).join("\\n\\n")
              );
            }
            if (data.status) renderStatus(data.status);
            loadStats();
          } catch (err) {
            showLog("STDERR // SYNC ERROR", "Sync error: " + err.message);
          } finally {
            btnSync.disabled = false;
          }
        });

        loadStatus();
        loadStats();
      })();
    </script>
    <script>
      (function () {
        var listEl = document.getElementById("rtk-live-list");
        var sourceEl = document.getElementById("rtk-live-source");
        var toggleBtn = document.getElementById("rtk-live-toggle");
        var refreshBtn = document.getElementById("rtk-live-refresh");
        var badgeEl = document.getElementById("rtk-live-badge");
        if (!listEl) return;

        var paused = false;
        function esc(s) {
          return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        }
        function fmtTime(ms) {
          if (!ms) return "--:--:--";
          var d = new Date(Number(ms));
          if (isNaN(d.getTime())) return "--:--:--";
          return d.toTimeString().slice(0, 8);
        }
        function renderRows(events) {
          if (!Array.isArray(events) || events.length === 0) {
            listEl.innerHTML = '<div style="padding:1rem;color:var(--text-muted);font-family:monospace;font-size:12px;">Belum ada aktivitas RTK yang tercatat.</div>';
            return;
          }
          listEl.innerHTML = events.map(function (ev) {
            var isCli = ev.source === "cli";
            var srcLabel = isCli ? (ev.origin && ev.origin.startsWith("acp:") ? "ACP" : "CLI") : "GW";
            var srcCls = isCli ? "ts-live-src is-cli" : "ts-live-src is-gw";
            var saved = Number(ev.savedTokens || 0);
            var pct = Number(ev.savingsPct || 0);
            var saveCls = saved > 0 ? "ts-live-save is-pos" : "ts-live-save";
            var saveTxt = saved > 0
              ? "-" + pct.toFixed(0) + "% (" + saved.toLocaleString() + ")"
              : "0 tok";
            var rowCls = saved > 0 ? "ts-live-row is-saved" : "ts-live-row";
            var title = esc(ev.command + " | in: " + Number(ev.inputTokens || 0) + " | saved: " + saved + " | origin: " + (ev.origin || ""));
            return '<div class="' + rowCls + '" title="' + title + '">' +
              '<span class="ts-live-time">' + fmtTime(ev.timestamp) + '</span>' +
              '<span class="' + srcCls + '">' + esc(srcLabel) + '</span>' +
              '<span class="' + saveCls + '">' + esc(saveTxt) + '</span>' +
              '<span class="ts-live-cmd">' + esc(ev.command) + '</span>' +
            '</div>';
          }).join("");
        }

        async function pollLogs() {
          if (paused) return;
          var src = sourceEl ? sourceEl.value : "all";
          try {
            var res = await fetch("/api/rtk/logs?limit=40&source=" + encodeURIComponent(src), { cache: "no-store" });
            if (!res.ok) return;
            var data = await res.json();
            renderRows(data.events || []);
          } catch {}
        }

        if (sourceEl) sourceEl.addEventListener("change", pollLogs);
        if (refreshBtn) refreshBtn.addEventListener("click", function () {
          var prev = paused;
          paused = false;
          pollLogs().finally(function () { paused = prev; });
        });
        if (toggleBtn) toggleBtn.addEventListener("click", function () {
          paused = !paused;
          toggleBtn.textContent = paused ? "Resume" : "Pause";
          if (badgeEl) {
            badgeEl.textContent = paused ? "PAUSED" : "LIVE";
            badgeEl.className = paused ? "harness-badge is-missing" : "harness-badge is-synced";
          }
          if (!paused) pollLogs();
        });

        pollLogs();
        var timer = setInterval(function () {
          if (!document.hidden && !paused) pollLogs();
        }, 3000);
        var onVis = function () { if (!document.hidden && !paused) pollLogs(); };
        document.addEventListener("visibilitychange", onVis);
        if (window.__zrSwapCleanups) {
          window.__zrSwapCleanups.push(function () {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", onVis);
          });
        }
      })();
    </script>
  `;

  return renderLayout({
    title: t("nav.token_saver", {}, currentLang),
    activeTab: "token_saver",
    content,
    port,
    lang: currentLang,
  });
}

export async function handleSaveTokenSaver(c) {
  const body = await c.req.parseBody();
  const parseCheckbox = (val) => {
    const last = Array.isArray(val) ? val[val.length - 1] : val;
    return last === "true" || last === "on" || last === "1" ? "true" : "false";
  };

  if (body.token_saver_section !== undefined) {
    const tokenSaverRtk = parseCheckbox(body.token_saver_rtk);
    const tokenSaverCaveman = parseCheckbox(body.token_saver_caveman);
    const wasRtkEnabled = getSetting("token_saver_rtk") !== "false";
    setSetting("token_saver_rtk", tokenSaverRtk);
    setSetting("token_saver_caveman", tokenSaverCaveman);
    if (!wasRtkEnabled && tokenSaverRtk === "true") {
      void ensureRtkCliInstalled();
    }
  }
  return c.redirect("/dashboard/token-saver?saved=1");
}
