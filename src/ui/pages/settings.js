import { getAllSettings, setSetting, getSetting } from "../../services/settings.js";
import { renderLayout, icon } from "../layout.js";
import { escapeHtml } from "../html.js";
import { t, DEFAULT_LANGUAGE } from "../i18n/index.js";
import { getBindHost, isLoopbackHost } from "../../security.js";
import { countActiveApiKeys } from "../../services/apiKeys.js";
import { listCombos } from "../../services/combos.js";
import { getAvailableModels, getProvider } from "../../providers/index.js";
import { dlpModeFrom } from "../../services/dlp.js";
import { ensureRtkCliInstalled } from "../../services/rtkCli.js";
import {
  isLoginRequired,
  setLoginRequired,
  setDashboardPassword,
  resetDashboardPassword,
  MIN_PASSWORD_LENGTH,
  checkPasswordChange,
} from "../../services/dashboardAuth.js";

/**
 * Options of the default fallback picker: plain models grouped per provider,
 * plus the active combos, which are cross-provider chains in their own right.
 * A value saved earlier stays selectable even when its provider, model, or combo
 * has since gone away, so saving an unrelated setting never drops it silently.
 */
function fallbackOptions(current) {
  const byProvider = new Map();
  for (const model of getAvailableModels()) {
    const providerId = model.owned_by || "lain";
    if (!byProvider.has(providerId)) byProvider.set(providerId, []);
    byProvider.get(providerId).push(model.id);
  }

  const providerName = (providerId) => getProvider(providerId)?.name || providerId;
  const modelGroups = [...byProvider.keys()]
    .sort((a, b) => providerName(a).localeCompare(providerName(b)))
    .map((providerId) => {
      const options = byProvider
        .get(providerId)
        .sort()
        .map(
          (id) =>
            `<option value="${escapeHtml(id)}"${id === current ? " selected" : ""}>${escapeHtml(id)}</option>`
        )
        .join("");
      return `<optgroup label="${escapeHtml(providerName(providerId))}">${options}</optgroup>`;
    })
    .join("");

  const activeCombos = listCombos().filter((combo) => combo.enabled);
  const comboOptions = activeCombos
    .map(
      (combo) =>
        `<option value="${escapeHtml(combo.name)}"${combo.name === current ? " selected" : ""}>${escapeHtml(combo.name)}</option>`
    )
    .join("");
  const comboGroup = comboOptions ? `<optgroup label="Combo">${comboOptions}</optgroup>` : "";

  const known = new Set([...byProvider.values()].flat().concat(activeCombos.map((c) => c.name)));
  const staleOption =
    current && !known.has(current)
      ? `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)} (tidak aktif)</option>`
      : "";

  return `<option value=""${current ? "" : " selected"}>Nonaktif</option>${staleOption}${comboGroup}${modelGroups}`;
}

/**
 * One settings section. Every section is its own card so a long page stays
 * scannable, while the single form around them keeps one save action and one
 * POST handler — a per-card form would need partial writes, and a missing
 * checkbox in a partial POST reads as "off".
 */
function parseCheckbox(value) {
  const values = Array.isArray(value) ? value : [value];
  return values.some((item) => item === "true" || item === "on") ? "true" : "false";
}

function sectionCard({ id, iconName, title, hint, rows }) {
  return `
    <section class="card" id="${id}">
      <div class="section-head">
        <span class="editorial-label">${id === "security" ? "[AUTHENTICATION]" : id === "routing" ? "[NETWORK &amp; SYNC]" : "[NETWORK &amp; SYNC]"}</span>
        <h3>${icon(iconName, 16)} ${title}</h3>
        <p class="hint">${hint}</p>
      </div>
      ${rows}
    </section>`;
}

/**
 * Render Settings Control page
 */
export function renderSettingsPage(port = 20120, query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const settings = getAllSettings();
  const selectedLang = currentLang === "en" ? "en" : "id";

  const isRequireAuth = settings.require_api_key === "true";
  const comboHoldCount = settings.combo_round_robin_count || "1";
  const isTrafficGuard = settings.traffic_guard_enabled !== "false";
  const maxConcurrency = settings.max_account_concurrency || "2";
  const isJitter = settings.request_jitter_enabled !== "false";
  const fallbackModel = settings.default_fallback_model || "";
  const dlpMode = dlpModeFrom(settings);
  const isRtkEnabled = settings.token_saver_rtk !== "false";
  const isCavemanEnabled = settings.token_saver_caveman === "true";
  const forcedByBind = !isLoopbackHost(getBindHost());
  const activeKeys = countActiveApiKeys();
  const isSaved = query.saved === "1" || query.saved === "true";
  const isReset = query.reset === "1" || query.reset === "true";
  const passwordError = query.pw_error ? String(query.pw_error) : "";
  const isLoginReq = isLoginRequired();

  let authNote = "";
  if (forcedByBind) {
    authNote = `<p class="setting-note setting-note-warning">Selalu ditegakkan: Zenith Router terikat ke ${escapeHtml(getBindHost())}.</p>`;
  } else if (isRequireAuth && activeKeys === 0) {
    authNote = `<p class="setting-note setting-note-danger">Tidak ada kunci API aktif: semua request /v1 ditolak. Buat satu di Kunci API.</p>`;
  }

  const content = `
    ${
      isSaved
        ? `<div class="notice notice-ok"><span>Pengaturan Gateway berhasil disimpan.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
        : ""
    }
    ${
      isReset
        ? `<div class="notice notice-ok"><span>Password dashboard berhasil direset ke default (<code>123456</code>).</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
        : ""
    }
    ${
      passwordError
        ? `<div class="notice notice-error"><span>Gagal mengubah password: ${escapeHtml(passwordError)}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
        : ""
    }
    <form action="/dashboard/settings" method="POST">
      ${sectionCard({
        id: "general",
        iconName: "gear",
        title: currentLang === "en" ? "General &amp; Appearance" : "Umum &amp; Tampilan",
        hint: currentLang === "en" ? "Interface preferences and language settings." : "Preferensi antarmuka dan pengaturan bahasa.",
        rows: `
        <div class="setting-row">
          <div class="setting-info">
            <strong>${currentLang === "en" ? "Dashboard Language" : "Bahasa Dashboard"}</strong>
            <p class="hint">${currentLang === "en" ? "Web dashboard interface language." : "Bahasa tampilan antarmuka web dashboard."}</p>
          </div>
          <div class="setting-action">
            <select name="ui_language" class="input-select">
              <option value="id" ${selectedLang === "id" ? "selected" : ""}>Bahasa Indonesia</option>
              <option value="en" ${selectedLang === "en" ? "selected" : ""}>English</option>
            </select>
          </div>
        </div>`,
      })}

      ${sectionCard({
        id: "access",
        iconName: "key",
        title: "Access &amp; Security",
        hint: "Keamanan akses API inferensi /v1 dan proteksi dashboard.",
        rows: `
        <div class="setting-row">
          <div class="setting-info">
            <strong>Wajibkan Kunci API untuk Akses Gateway</strong>
            <p class="hint">Klien harus mengirim kunci Zenith Router dari halaman Kunci API (Authorization: Bearer atau x-api-key) untuk memakai /v1.</p>
            ${authNote}
          </div>
          <div class="setting-action">
            <label class="switch" aria-label="Wajibkan Kunci API">
              <input type="checkbox" name="require_api_key" value="true" ${isRequireAuth ? "checked" : ""} />
              <span class="slider"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <strong>Wajibkan Login Dashboard</strong>
            <p class="hint">Meminta password saat membuka dashboard di browser. Nonaktifkan jika hanya diakses lokal tanpa proteksi.</p>
          </div>
          <div class="setting-action">
            <label class="switch" aria-label="Wajibkan Login Dashboard">
              <input type="checkbox" name="require_login" value="true" ${isLoginReq ? "checked" : ""} />
              <span class="slider"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <strong>Mode DLP (Data Loss Prevention)</strong>
            <p class="hint">Pindai isi request keluar ke provider eksternal untuk mendeteksi kunci API, token, dan rahasia sensitif.</p>
          </div>
          <div class="setting-action">
            <select name="dlp_mode" class="input-select">
              <option value="off" ${dlpMode === "off" ? "selected" : ""}>Nonaktif (Off)</option>
              <option value="redact" ${dlpMode === "redact" ? "selected" : ""}>Sensor (Redact)</option>
              <option value="block" ${dlpMode === "block" ? "selected" : ""}>Blokir (Block)</option>
            </select>
          </div>
        </div>

        <div class="setting-row setting-row-password" id="password">
          <style>
            #password.setting-row,
            #password.setting-row-password {
              flex-direction: column;
              align-items: stretch;
              gap: 0.85rem;
            }
            #password .password-controls-grid {
              display: grid;
              grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
              align-items: end;
              gap: 0.75rem;
              width: 100%;
            }
            #password .password-controls-grid .field {
              display: flex;
              flex-direction: column;
              gap: 0.35rem;
              min-width: 0;
              margin-bottom: 0;
            }
            #password .password-controls-grid .field-action {
              display: flex;
              align-items: flex-end;
              margin-bottom: 0;
            }
            #password .password-controls-grid .input-password-wrap input {
              box-sizing: border-box;
              height: 38px;
            }
            #password .password-controls-grid .btn-reset-pw {
              box-sizing: border-box;
              height: 38px;
              white-space: nowrap;
              display: inline-flex;
              align-items: center;
              justify-content: center;
              padding: 0 0.85rem;
              font-size: 0.85rem;
            }
            @media (max-width: 760px) {
              #password .password-controls-grid {
                grid-template-columns: 1fr;
              }
              #password .password-controls-grid .btn-reset-pw {
                width: 100%;
              }
            }
          </style>
          <div class="setting-info" style="width: 100%;">
            <strong>Ubah Password Dashboard</strong>
            <p class="hint">Password awal adalah <code>123456</code>. Ganti memerlukan password saat ini; minimal ${MIN_PASSWORD_LENGTH} karakter untuk password baru. Reset ke default juga memerlukan password saat ini.</p>
          </div>
          <div class="password-controls-grid">
            <div class="field">
              <label for="current_password" class="field-label">${currentLang === "en" ? "Current password" : "Password saat ini"}</label>
              <div class="input-password-wrap">
                <input type="password" id="current_password" name="current_password" placeholder="••••••" autocomplete="current-password" />
                <button type="button" class="btn-toggle-pw" data-toggle-password="current_password" title="${currentLang === "en" ? "Toggle password visibility" : "Lihat password"}" aria-label="${currentLang === "en" ? "Toggle password visibility" : "Lihat password"}">
                  <span class="icon-eye">${icon("eye", 15)}</span>
                  <span class="icon-eye-off">${icon("eyeOff", 15)}</span>
                </button>
              </div>
            </div>
            <div class="field">
              <label for="new_password" class="field-label">${currentLang === "en" ? "New password" : "Password baru"}</label>
              <div class="input-password-wrap">
                <input type="password" id="new_password" name="new_password" placeholder="${t("settings.password_len_hint", { min: MIN_PASSWORD_LENGTH }, currentLang)}" autocomplete="new-password" />
                <button type="button" class="btn-toggle-pw" data-toggle-password="new_password" title="${currentLang === "en" ? "Toggle password visibility" : "Lihat password"}" aria-label="${currentLang === "en" ? "Toggle password visibility" : "Lihat password"}">
                  <span class="icon-eye">${icon("eye", 15)}</span>
                  <span class="icon-eye-off">${icon("eyeOff", 15)}</span>
                </button>
              </div>
            </div>
            <div class="field-action">
              <button type="submit" formaction="/dashboard/settings/password/reset" formmethod="POST" class="btn btn-danger btn-sm btn-reset-pw" data-confirm="Kembalikan password dashboard ke default (123456)? Password saat ini tetap diperlukan." data-confirm-ok="Reset">Reset ke Default (123456)</button>
            </div>
          </div>
        </div>`,
      })}

      ${sectionCard({
        id: "tokensaver",
        iconName: "bolt",
        title: escapeHtml(t("token_saver.title", {}, currentLang)),
        hint: escapeHtml(t("token_saver.subtitle", {}, currentLang)),
        rows: `
        <input type="hidden" name="token_saver_section" value="true" />
        <div class="setting-row">
          <div class="setting-info">
            <strong>${escapeHtml(t("token_saver.rtk_label", {}, currentLang))}</strong>
            <p class="hint">${escapeHtml(t("token_saver.rtk_hint", {}, currentLang))}</p>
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

        <div class="setting-row" id="rtk-cli-panel" style="display:block;padding-top:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <div>
              <strong>RTK CLI &amp; Multi-Harness Sync</strong>
              <p class="hint" id="rtk-cli-status-text" style="margin:4px 0 0;">Memeriksa status rtk-ai/rtk...</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="rtk-btn-install">Install / Cek CLI</button>
              <button type="button" class="btn btn-sm" id="rtk-btn-refresh">Scan Harness</button>
              <button type="button" class="btn btn-sm" id="rtk-btn-preview">Preview Init</button>
              <button type="button" class="btn btn-primary btn-sm" id="rtk-btn-sync">Sync Terpilih</button>
            </div>
          </div>
          <div id="rtk-harness-list" style="margin-top:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;"></div>
          <div id="rtk-preview-box" style="display:none;margin-top:12px;padding:10px;border-radius:8px;background:rgba(0,0,0,0.22);border:1px solid var(--border);font-family:monospace;font-size:12px;white-space:pre-wrap;max-height:260px;overflow:auto;"></div>
        </div>`,
      })}

      ${sectionCard({
        id: "selection",
        iconName: "list",
        title: "Account Selection",
        hint: "Bagaimana Zenith Router memilih anggota combo. Urutan akun (#1, #2, dst.) diatur di halaman detail tiap provider.",
        rows: `
        <div class="setting-row">
          <div class="setting-info">
            <strong>Batas Giliran Combo</strong>
            <p class="hint">Jumlah request berturut-turut yang memakai anggota yang sama sebelum rotasi maju. Hanya berlaku pada combo berstrategi giliran; default 1.</p>
          </div>
          <div class="setting-action">
            <input type="number" min="1" step="1" name="combo_round_robin_count" class="input-select" value="${escapeHtml(comboHoldCount)}" />
          </div>
        </div>`,
      })}

      ${sectionCard({
        id: "protection",
        iconName: "bolt",
        title: "Account Protection",
        hint: "Penjaga agar pola request tidak terlihat seperti bot dan tidak kena rate limit.",
        rows: `
        <div class="setting-row">
          <div class="setting-info">
            <strong>Penjaga Lalu Lintas Akun (Traffic Guard)</strong>
            <p class="hint">Membatasi request bersamaan per akun OAuth agar tidak terdeteksi bot dan kena rate limit.</p>
          </div>
          <div class="setting-action">
            <label class="switch" aria-label="Penjaga Lalu Lintas Akun">
              <input type="checkbox" name="traffic_guard_enabled" value="true" ${isTrafficGuard ? "checked" : ""} />
              <span class="slider"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <strong>Batas Konkurensi per Akun</strong>
            <p class="hint">Jumlah maksimum request in-flight bersamaan untuk satu akun saat Penjaga Lalu Lintas aktif.</p>
          </div>
          <div class="setting-action">
            <select name="max_account_concurrency" class="input-select">
              <option value="1" ${maxConcurrency === "1" ? "selected" : ""}>Maks 1 bersamaan</option>
              <option value="2" ${maxConcurrency === "2" ? "selected" : ""}>Maks 2 bersamaan</option>
              <option value="3" ${maxConcurrency === "3" ? "selected" : ""}>Maks 3 bersamaan</option>
              <option value="5" ${maxConcurrency === "5" ? "selected" : ""}>Maks 5 bersamaan</option>
            </select>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <strong>Jeda & Jitter Seperti Manusia</strong>
            <p class="hint">Memberi jeda acak kecil (100–300ms) antar request berurutan untuk memutus pola burst bot.</p>
          </div>
          <div class="setting-action">
            <label class="switch" aria-label="Jeda & Jitter Seperti Manusia">
              <input type="checkbox" name="request_jitter_enabled" value="true" ${isJitter ? "checked" : ""} />
              <span class="slider"></span>
            </label>
          </div>
        </div>`,
      })}

      ${sectionCard({
        id: "routing",
        iconName: "brain",
        title: "Routing &amp; Fallback",
        hint: "Ke mana request dialihkan saat model atau combo yang diminta tidak bisa melayani.",
        rows: `
        <div class="setting-row">
          <div class="setting-info">
            <strong>Default Fallback Model</strong>
            <p class="hint">Model atau combo yang dipakai otomatis saat model yang diminta kena rate limit, kuota habis, atau gangguan upstream. Nonaktif berarti tidak ada cadangan.</p>
          </div>
          <div class="setting-action">
            <select name="default_fallback_model" class="input-select">
              ${fallbackOptions(fallbackModel)}
            </select>
          </div>
        </div>`,
      })}

      <div class="settings-actions">
        <span class="hint">Perubahan berlaku setelah disimpan.</span>
        <button type="submit" class="btn btn-primary">Simpan Pengaturan</button>
      </div>
    </form>
    <script>
      (function () {
        const statusEl = document.getElementById("rtk-cli-status-text");
        const listEl = document.getElementById("rtk-harness-list");
        const previewEl = document.getElementById("rtk-preview-box");
        const btnInstall = document.getElementById("rtk-btn-install");
        const btnRefresh = document.getElementById("rtk-btn-refresh");
        const btnPreview = document.getElementById("rtk-btn-preview");
        const btnSync = document.getElementById("rtk-btn-sync");
        if (!statusEl || !listEl) return;

        let pollTimer = null;
        function selectedAgents() {
          return Array.from(listEl.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value);
        }
        function renderStatus(data) {
          const st = data.installState || {};
          if (st.status === "installing") {
            statusEl.textContent = "OS: " + data.platform + " | Menginstall rtk-ai/rtk: " + (st.message || "berjalan...");
            if (!pollTimer) pollTimer = setTimeout(() => { pollTimer = null; loadStatus(); }, 2500);
          } else if (data.installed) {
            const newInfo = data.newHarnessCount > 0 ? " | " + data.newHarnessCount + " harness baru terdeteksi!" : "";
            statusEl.textContent = "OS: " + data.platform + " | Terpasang: " + (data.version || data.binaryPath) + newInfo;
          } else if (st.status === "error") {
            statusEl.textContent = "OS: " + data.platform + " | Gagal install: " + (st.error || st.message);
          } else {
            statusEl.textContent = "OS: " + data.platform + " | rtk-ai/rtk belum terpasang (klik Install / Cek CLI atau aktifkan toggle RTK).";
          }

          const harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
          const sorted = harnesses.slice().sort((a, b) => Number(b.detected) - Number(a.detected));
          listEl.innerHTML = sorted.map((h) => {
            const checked = h.detected ? "checked" : "";
            const badge = h.isNew
              ? '<span style="color:#ffd166;font-weight:700;">[NEW]</span>'
              : h.synced
                ? '<span style="color:#06d6a0;">[SYNCED]</span>'
                : h.detected
                  ? '<span style="color:#4cc9f0;">[DETECTED]</span>'
                  : '<span style="opacity:0.55;">[NOT FOUND]</span>';
            const reason = h.reason ? '<div style="font-size:11px;opacity:0.7;word-break:break-all;">' + h.reason.replace(/</g, "&lt;") + '</div>' : '';
            return '<label style="display:flex;align-items:flex-start;gap:8px;padding:8px;border:1px solid var(--border);border-radius:6px;cursor:pointer;opacity:' + (h.detected ? "1" : "0.6") + ';">' +
              '<input type="checkbox" value="' + h.id + '" ' + checked + ' style="margin-top:3px;" />' +
              '<div><div style="font-size:13px;font-weight:600;">' + h.name + ' ' + badge + '</div>' +
              '<div style="font-size:11px;opacity:0.75;">' + h.integration + ' &bull; <code>' + h.initCommand + '</code></div>' + reason + '</div></label>';
          }).join("");
        }

        async function loadStatus() {
          try {
            const res = await fetch("/api/rtk/status");
            const data = await res.json();
            renderStatus(data);
          } catch (err) {
            statusEl.textContent = "Gagal memuat status RTK: " + err.message;
          }
        }

        btnRefresh?.addEventListener("click", loadStatus);
        btnInstall?.addEventListener("click", async () => {
          btnInstall.disabled = true;
          try {
            const res = await fetch("/api/rtk/install", { method: "POST" });
            const data = await res.json();
            if (data.status) renderStatus(data.status);
            else await loadStatus();
          } finally {
            btnInstall.disabled = false;
          }
        });

        btnPreview?.addEventListener("click", async () => {
          const agents = selectedAgents();
          previewEl.style.display = "block";
          previewEl.textContent = "Menjalankan preview (--dry-run)...";
          try {
            const res = await fetch("/api/rtk/preview", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ agents }),
            });
            const data = await res.json();
            if (!data.previews || data.previews.length === 0) {
              previewEl.textContent = "Tidak ada harness terpilih untuk di-preview.";
              return;
            }
            previewEl.textContent = data.previews.map((p) =>
              "[" + p.name + "] $ " + p.command + "\n" + p.output
            ).join("\n\n---\n\n");
          } catch (err) {
            previewEl.textContent = "Preview gagal: " + err.message;
          }
        });

        btnSync?.addEventListener("click", async () => {
          const agents = selectedAgents();
          if (agents.length === 0) {
            previewEl.style.display = "block";
            previewEl.textContent = "Pilih minimal satu harness untuk di-sync.";
            return;
          }
          btnSync.disabled = true;
          previewEl.style.display = "block";
          previewEl.textContent = "Menjalankan rtk init untuk " + agents.join(", ") + "...";
          try {
            const res = await fetch("/api/rtk/sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ agents }),
            });
            const data = await res.json();
            if (data.error) {
              previewEl.textContent = "Sync gagal: " + data.error;
            } else {
              previewEl.textContent = (data.results || []).map((r) =>
                "[" + (r.ok ? "OK" : "ERR") + "] " + r.name + " ($ " + r.command + ")\n" + r.output
              ).join("\n\n");
            }
            if (data.status) renderStatus(data.status);
          } catch (err) {
            previewEl.textContent = "Sync error: " + err.message;
          } finally {
            btnSync.disabled = false;
          }
        });

        loadStatus();
      })();
    </script>
  `;

  return renderLayout({
    title: currentLang === "en" ? "Settings" : "Pengaturan",
    activeTab: "settings",
    content,
    port,
    lang: currentLang,
  });
}

/**
 * Handle form POST /dashboard/settings
 *
 * Semua validasi (termasuk penggantian password) dijalankan lebih dulu; baru
 * setelah semua lulus nilai ditulis. Dulu setting disimpan sebelum password
 * divalidasi, sehingga password ditolak tetapi setting tetap berubah (F-02).
 */
export async function handleSaveSettings(c) {
  const body = await c.req.parseBody();

  const requireKey = parseCheckbox(body.require_api_key);
  const requireLogin = parseCheckbox(body.require_login) === "true";
  const trafficGuard = parseCheckbox(body.traffic_guard_enabled);
  const maxConcurrency = String(Number(body.max_account_concurrency) || 2);
  const requestJitter = parseCheckbox(body.request_jitter_enabled);
  const comboHoldCount = String(Math.max(1, Math.trunc(Number(body.combo_round_robin_count) || 1)));
  const fallbackModel = String(body.default_fallback_model || "").trim();
  const rawDlpMode = String(body.dlp_mode || "").toLowerCase().trim();
  const rawUiLang = String(body.ui_language || "").toLowerCase().trim();
  const tokenSaverRtk = parseCheckbox(body.token_saver_rtk);
  const tokenSaverCaveman = parseCheckbox(body.token_saver_caveman);

  // Ubah password jika new_password diisi. Divalidasi sebelum apa pun ditulis.
  const newPassword = String(body.new_password || "").trim();
  const currentPassword = String(body.current_password || "").trim();
  if (newPassword) {
    const check = checkPasswordChange(newPassword, currentPassword);
    if (!check.ok) {
      return c.redirect(`/dashboard/settings?pw_error=${encodeURIComponent(check.error)}`);
    }
  }

  setSetting("require_api_key", requireKey);
  setLoginRequired(requireLogin);
  setSetting("traffic_guard_enabled", trafficGuard);
  setSetting("max_account_concurrency", maxConcurrency);
  setSetting("request_jitter_enabled", requestJitter);
  setSetting("combo_round_robin_count", comboHoldCount);
  setSetting("default_fallback_model", fallbackModel);
  if (rawDlpMode === "off" || rawDlpMode === "redact" || rawDlpMode === "block") {
    setSetting("dlp_mode", rawDlpMode);
  }
  if (rawUiLang === "id" || rawUiLang === "en") {
    setSetting("ui_language", rawUiLang);
    const { setCookie } = await import("hono/cookie");
    setCookie(c, "zr_lang", rawUiLang, {
      path: "/",
      maxAge: 31536000,
      httpOnly: false,
      sameSite: "Lax",
    });
  }
  // Only the Settings page submits this marker. Other partial POSTs to this
  // handler must not turn Token Saver options off just because checkboxes are absent.
  if (body.token_saver_section !== undefined) {
    const wasRtkEnabled = getSetting("token_saver_rtk") !== "false";
    setSetting("token_saver_rtk", tokenSaverRtk);
    setSetting("token_saver_caveman", tokenSaverCaveman);
    if (!wasRtkEnabled && tokenSaverRtk === "true") {
      // Non-blocking background install when RTK is switched on.
      void ensureRtkCliInstalled();
    }
  }
  if (newPassword) {
    setDashboardPassword(newPassword, currentPassword);
  }

  return c.redirect("/dashboard/settings?saved=1");
}

/**
 * Handle form POST /dashboard/settings/password/reset
 * Mengembalikan password dashboard ke default (123456).
 * Password lama wajib dikirim ulang (re-autentikasi, F-02).
 */
export async function handleResetDashboardPassword(c) {
  const body = await c.req.parseBody();
  const currentPassword = String(body.current_password || "").trim();
  try {
    resetDashboardPassword(currentPassword);
  } catch (err) {
    return c.redirect(`/dashboard/settings?pw_error=${encodeURIComponent(err.message)}`);
  }
  return c.redirect("/dashboard/settings?reset=1#password");
}
