import { listProxyPools, getProxyRotationStrategy } from "../../../services/proxyPools.js";
import { findDuplicateEgressIps } from "../../../services/proxyEgressProbe.js";
import { getConnections } from "../../../db/index.js";
import { getAllProviders } from "../../../providers/index.js";
import { escapeHtml } from "../../html.js";
import { renderLayout, icon } from "../../layout.js";
import { t, DEFAULT_LANGUAGE } from "../../i18n/index.js";
import { renderProxyRow } from "./rows.js";
import { PROXIES_CSS } from "./styles.js";
import { PROXIES_CLIENT_SCRIPT } from "./clientScript.js";

export function renderProxyContent(query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const pools = listProxyPools();
  const allConnections = getConnections();
  const poolNamesMap = Object.fromEntries(pools.map((p) => [p.id, p.name]));
  const activeCount = pools.filter((p) => Number(p.is_active) === 1).length;

  const notice =
    query.imported === "1"
      ? (() => {
          const created = Number(query.created) || 0;
          const skipped = Number(query.skipped) || 0;
          const failed = Number(query.failed) || 0;
          const cls = created === 0 && failed > 0 ? "notice-error" : "notice-ok";
          return `<div class="notice ${cls}"><span>Dibuat: ${created} · Dilewati: ${skipped} · Gagal: ${failed}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`;
        })()
      : query.probed === "1"
        ? query.ok === "1"
          ? `<div class="notice notice-ok"><span>IP keluar tercatat. Lihat baris Exit IP di daftar.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
          : `<div class="notice notice-error"><span>${escapeHtml(query.msg || "Cek IP keluar gagal.")}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
      : query.tested === "1"
        ? query.ok === "1"
          ? `<div class="notice notice-ok"><span>Tes proxy berhasil. Hasil tersimpan di daftar.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
          : `<div class="notice notice-error"><span>Tes proxy gagal. Lihat pesan error di daftar.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
        : query.updated === "1"
          ? `<div class="notice notice-ok"><span>Proxy diperbarui. Akun yang memakainya langsung memakai alamat baru.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
          : query.deleted === "1"
            ? `<div class="notice notice-ok"><span>Proxy dihapus dari daftar.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
            : query.toggled === "1"
              ? `<div class="notice notice-ok"><span>Status aktif proxy diperbarui.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
              : query.created === "1"
                ? `<div class="notice notice-ok"><span>Proxy berhasil ditambahkan.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
                : query.error === "1"
                  ? `<div class="notice notice-error"><span>${escapeHtml(query.msg || "Proxy gagal diproses.")}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
                  : "";

  const emptyState = `
    <div class="proxy-empty-editorial" style="text-align: center; padding: 3.5rem 1.5rem; background: var(--surface); border: var(--bw-thick) dashed var(--border-subtle); margin-bottom: 2rem;">
      <div style="margin-bottom: 1rem; color: var(--accent); display: inline-flex; padding: 0.85rem; background: var(--surface-2); border: var(--bw) solid var(--border); box-shadow: var(--hard-sm);">${icon("lan", 40)}</div>
      <p style="font-weight: 900; margin-bottom: 0.35rem; font-size: 1.15rem; text-transform: uppercase; letter-spacing: -0.02em;">Belum ada entri proxy pool</p>
      <p class="hint" style="max-width: 440px; margin: 0 auto 1.5rem auto; line-height: 1.55;">
        Tambahkan proxy pool pertama Anda, lalu hubungkan ke akun atau provider untuk mengarahkan lalu lintas.
      </p>
      <button type="button" class="btn btn-primary" onclick="openModal('add-proxy-modal')">
        ${icon("plus", 16)} Add Proxy Pool
      </button>
    </div>`;

  const noAuthProviders = getAllProviders().filter((p) => p.noAuth);
  const noAuthRotatingProviders = noAuthProviders.filter((p) => getProxyRotationStrategy(p.id) !== "off");

  const duplicateIds = new Set(
    findDuplicateEgressIps().flatMap((d) => d.poolIds.map(Number))
  );
  const listBody =
    pools.length === 0
      ? emptyState
      : `<div class="proxy-grid-editorial">${pools.map((p, idx) => renderProxyRow(p, noAuthRotatingProviders, duplicateIds, idx)).join("")}</div>`;

  const rotationRows = noAuthProviders
    .map((p) => {
      const currentStrategy = getProxyRotationStrategy(p.id);
      const isRotating = currentStrategy !== "off";
      const boundToPools = pools.filter((pool) => (pool.boundAccounts || []).some((a) => a.provider === p.id));
      let statusBadge = "";
      if (isRotating) {
        statusBadge = `<span class="pill pill-accent" title="Terhubung ke pool rotasi via strategi ${currentStrategy}"><span class="dot dot-success"></span>Rotasi (${activeCount} node aktif)</span>`;
      } else if (boundToPools.length > 0) {
        statusBadge = `<span class="pill pill-info" title="Terikat ke ${boundToPools.map((b) => b.name).join(', ')}"><span class="dot dot-success"></span>Terikat (${boundToPools.length} pool)</span>`;
      } else {
        statusBadge = `<span class="pill pill-muted">Langsung (Tanpa Proxy)</span>`;
      }
      return `
      <tr class="editorial-rotation-row">
        <td>
          <div class="editorial-provider-cell">
            <strong class="editorial-provider-name">${escapeHtml(p.name)}</strong>
            <span class="editorial-provider-id font-mono hint">(${escapeHtml(p.id)})</span>
          </div>
        </td>
        <td>${statusBadge}</td>
        <td>
          <form action="/dashboard/providers/proxy-rotation" method="POST" class="editorial-rotation-form" style="display: flex; gap: 0.5rem; align-items: center; margin: 0;">
            <input type="hidden" name="provider" value="${escapeHtml(p.id)}" />
            <select name="strategy" class="input-select editorial-select" style="font-size: 0.85rem; padding: 0.35rem 0.55rem;">
              <option value="off"${currentStrategy === "off" ? " selected" : ""}>Tidak aktif</option>
              <option value="round_robin"${currentStrategy === "round_robin" ? " selected" : ""}>Bergiliran</option>
              <option value="random"${currentStrategy === "random" ? " selected" : ""}>Acak</option>
            </select>
            <button type="submit" class="btn btn-sm btn-ghost">Simpan</button>
          </form>
        </td>
      </tr>`;
    })
    .join("");

  const rotationCard =
    noAuthProviders.length > 0
      ? `
    <div class="editorial-rotation-panel" style="margin-top: 2rem;">
      <div class="editorial-panel-header">
        <div class="editorial-tag-strip">NO-AUTH MESH ROTATION // SYSTEM DISPATCH</div>
        <div class="editorial-panel-title-row">
          <div>
            <h3 class="editorial-panel-title">Rotasi Proxy Provider Publik</h3>
            <p class="editorial-panel-desc">
              Provider tanpa akun (keyless/publik) dapat merotasi alamat proxy aktif untuk mendistribusikan beban IP dan menghindari rate limit.
            </p>
          </div>
          <span class="mesh-nodes-badge">MESH NODES: ${activeCount} AKTIF</span>
        </div>
      </div>
      <div class="editorial-table-wrap">
        <table class="editorial-table table" style="width: 100%;">
          <thead>
            <tr>
              <th>PROVIDER</th>
              <th style="width: 240px;">STATUS KETERHUBUNGAN</th>
              <th style="width: 280px;">STRATEGI ROTASI</th>
            </tr>
          </thead>
          <tbody>
            ${rotationRows}
          </tbody>
        </table>
      </div>
    </div>`
      : "";

  const pageStyles = `
    <style>
      ${PROXIES_CSS}
    </style>
  `;

  const accountCheckboxesHtml =
    allConnections.length === 0
      ? `<p class="hint" style="text-align: center; padding: 1rem 0.5rem; margin: 0;">Belum ada akun provider yang terhubung. Tambahkan akun di halaman Providers terlebih dahulu.</p>`
      : allConnections
          .map((conn) => {
            return `
        <div class="bound-account-row" style="display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; padding: 0.45rem 0.5rem; border-radius: var(--radius); border-bottom: 1px solid var(--border-subtle); min-height: 38px;">
          <div style="display: flex; align-items: center; gap: 0.6rem; min-width: 0; flex: 1;">
            <input
              type="checkbox"
              name="bound_connection_ids"
              value="${conn.id}"
              id="edit-bound-conn-${conn.id}"
              class="edit-bound-conn-checkbox"
              data-conn-id="${conn.id}"
              data-current-pool="${conn.proxy_pool_id || ""}"
              style="width: 16px; height: 16px; margin: 0; accent-color: var(--accent); cursor: pointer; flex-shrink: 0;"
            />
            <label for="edit-bound-conn-${conn.id}" style="margin: 0; font-size: 0.85rem; font-weight: normal; cursor: pointer; display: flex; align-items: center; gap: 0.4rem; min-width: 0; text-transform: none; letter-spacing: normal;">
              <span class="pill pill-soft" style="font-size: 0.72rem; padding: 0.1rem 0.35rem; flex-shrink: 0;">${escapeHtml(conn.provider)}</span>
              <span style="font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(conn.name)}</span>
            </label>
          </div>
          <span class="bound-status-badge" id="bound-status-${conn.id}" style="flex-shrink: 0; font-size: 0.72rem;"></span>
        </div>`;
          })
          .join("");

  return `
    ${pageStyles}
    ${notice}

    <div class="proxy-editorial-hero">
      <div class="proxy-hero-meta">
        <h1 class="sr-only" style="display:none;" aria-hidden="true">${escapeHtml(t("proxies.title", {}, currentLang))}</h1>
        <span class="proxy-hero-tag">EGRESS TRAFFIC CONTROL // LAYER 4/7 POOL</span>
        <p class="proxy-hero-subtitle">${escapeHtml(t("proxies.subtitle", {}, currentLang))}</p>
      </div>
      <div class="proxy-hero-actions">
        <button type="button" class="btn btn-secondary" onclick="openModal('batch-import-modal')">
          ${icon("upload", 16)} <span>${escapeHtml(t("proxies.btn_import", {}, currentLang))}</span>
        </button>
        <button type="button" class="btn btn-primary" onclick="openModal('add-proxy-modal')">
          ${icon("plus", 16)} <span>${escapeHtml(t("proxies.btn_add", {}, currentLang))}</span>
        </button>
      </div>
    </div>

    <div class="proxy-editorial-command-bar">
      <div class="proxy-command-bar-left">
        ${
          pools.length > 0
            ? `<div class="proxy-select-all-box">
          <input type="checkbox" data-select-all="proxies" id="select-all-proxies" autocomplete="off" class="proxy-checkbox" aria-label="Pilih semua proxy" />
          <label for="select-all-proxies" class="proxy-select-all-label">Pilih semua</label>
        </div>`
            : ""
        }
        <div class="proxy-stats-pills">
          <span class="pill pill-bold">Total: ${pools.length}</span>
          <span class="pill pill-success pill-bold">Active: ${activeCount}</span>
          ${
            noAuthRotatingProviders.length > 0
              ? noAuthRotatingProviders.map((p) => {
                  const strat = getProxyRotationStrategy(p.id);
                  const stratLabel = strat === "round_robin" ? "Bergiliran" : "Acak";
                  return `<span class="pill pill-accent" title="Provider noAuth terhubung ke pool via rotasi ${stratLabel}"><span class="dot dot-success"></span>noAuth: ${escapeHtml(p.name)} (${stratLabel})</span>`;
                }).join(" ")
              : ""
          }
        </div>
      </div>

      ${
        pools.length > 0
          ? `<form id="proxy-bulk-form" method="POST" class="proxy-bulk-actions-form">
        <button type="submit" class="btn btn-sm btn-ghost" formaction="/dashboard/proxies/refresh-all" title="Re-test konektivitas dan probe exit IP semua node aktif (maks. 5 paralel, aman tanpa memutus SSE)">
          Refresh All Nodes
        </button>
        <button type="submit" class="btn btn-sm btn-ghost" formaction="/dashboard/proxies/bulk-enable" data-requires-selection="proxies" disabled>
          Aktifkan Terpilih (<span data-selected-count="proxies">0</span>)
        </button>
        <button type="submit" class="btn btn-sm btn-ghost" formaction="/dashboard/proxies/bulk-disable" data-requires-selection="proxies" disabled>
          Nonaktifkan Terpilih (<span data-selected-count="proxies">0</span>)
        </button>
        <button type="submit" class="btn btn-sm btn-danger" formaction="/dashboard/proxies/bulk-delete" data-requires-selection="proxies" disabled data-confirm="Hapus semua proxy terpilih yang tidak dipakai akun?">
          Hapus Terpilih (<span data-selected-count="proxies">0</span>)
        </button>
      </form>`
          : ""
      }
    </div>

    ${listBody}

    ${rotationCard}

    <!-- Modal Add Proxy Pool -->
    <div class="modal-backdrop" id="add-proxy-modal" role="region" aria-labelledby="add-proxy-title">
      <div class="modal" style="max-width: 540px;">
        <h3 id="add-proxy-title" style="margin-bottom: 0.5rem;">Add Proxy Pool</h3>
        <p class="hint" style="margin-bottom: 1.25rem; line-height: 1.5;">
          Satu entri adalah satu alamat proxy untuk dipakai bersama oleh beberapa akun. Hanya skema <code>http://</code> yang didukung.
        </p>
        <form action="/dashboard/proxies/add" method="POST">
          <div class="field">
            <label for="add-proxy-name">Nama <span aria-hidden="true">*</span></label>
            <input
              type="text"
              id="add-proxy-name"
              name="name"
              placeholder="mis. rumah-id"
              maxlength="64"
              required
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
            <p class="hint">Nama unik untuk menandai proxy ini di daftar.</p>
          </div>
          <div class="field">
            <label for="add-proxy-url">Alamat proxy <span aria-hidden="true">*</span></label>
            <input
              type="text"
              id="add-proxy-url"
              name="url"
              placeholder="http://user:pass@127.0.0.1:7890"
              required
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
            <p class="hint">Format <code>http://user:pass@host:port</code> atau <code>http://host:port</code>. Password disamarkan di tampilan.</p>
          </div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.75rem;">
            <div class="field">
              <label for="add-proxy-kind">Mode Proxy</label>
              <select id="add-proxy-kind" name="kind" class="input-select" style="width: 100%;">
                <option value="single" selected>Single Proxy</option>
                <option value="gateway">Rotating Gateway / 1-Gate LB (mis. HAProxy :3128)</option>
              </select>
            </div>
            <div class="field">
              <label for="add-proxy-budget">Retry Budget (1–5, untuk Gateway)</label>
              <input type="number" id="add-proxy-budget" name="retry_budget" min="1" max="5" value="1" />
            </div>
          </div>
          <div class="field">
            <label for="add-proxy-rotate-url">Rotate Webhook URL (opsional)</label>
            <input type="text" id="add-proxy-rotate-url" name="rotate_url" placeholder="http://100.90.253.83:8405/rotate" autocorrect="off" autocapitalize="none" spellcheck="false" />
          </div>
          <div class="field">
            <label for="add-proxy-rotate-auth">Rotate Webhook Bearer Auth (opsional)</label>
            <input type="password" id="add-proxy-rotate-auth" name="rotate_auth" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" />
          </div>
          <div class="modal-actions" style="margin-top: 1.25rem;">
            <button type="button" class="btn btn-ghost" data-close-modal="add-proxy-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Tambah Proxy</button>
          </div>
        </form>
      </div>
    </div>

    <!-- Modal Edit Proxy Pool -->
    <div class="modal-backdrop" id="edit-proxy-modal" role="region" aria-labelledby="edit-proxy-title">
      <div class="modal" style="max-width: 540px;">
        <h3 id="edit-proxy-title" style="margin-bottom: 0.5rem;">Edit Proxy Pool</h3>
        <p class="hint" style="margin-bottom: 1.25rem; line-height: 1.5;">
          Perbarui konfigurasi proxy pool dan kelola akun provider yang terikat ke proxy ini.
        </p>
        <form action="/dashboard/proxies/update" method="POST" id="edit-proxy-form">
          <input type="hidden" id="edit-proxy-id" name="id" value="" />
          <input type="hidden" name="bound_accounts_present" value="1" />

          <div class="field">
            <label for="edit-proxy-name">Nama <span aria-hidden="true">*</span></label>
            <input type="text" id="edit-proxy-name" name="name" maxlength="64" required autocorrect="off" autocapitalize="none" spellcheck="false" />
          </div>
          <div class="field">
            <label for="edit-proxy-url">Alamat proxy <span aria-hidden="true">*</span></label>
            <input type="text" id="edit-proxy-url" name="url" required autocorrect="off" autocapitalize="none" spellcheck="false" />
            <p class="hint">Ketik <code>****</code> untuk mempertahankan sandi yang tersimpan.</p>
          </div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.75rem;">
            <div class="field">
              <label for="edit-proxy-kind">Mode Proxy</label>
              <select id="edit-proxy-kind" name="kind" class="input-select" style="width: 100%;">
                <option value="single">Single Proxy</option>
                <option value="gateway">Rotating Gateway / 1-Gate LB</option>
              </select>
            </div>
            <div class="field">
              <label for="edit-proxy-budget">Retry Budget (1–5)</label>
              <input type="number" id="edit-proxy-budget" name="retry_budget" min="1" max="5" value="1" />
            </div>
          </div>
          <div class="field">
            <label for="edit-proxy-rotate-url">Rotate Webhook URL (opsional)</label>
            <input type="text" id="edit-proxy-rotate-url" name="rotate_url" autocorrect="off" autocapitalize="none" spellcheck="false" />
          </div>
          <div class="field">
            <label for="edit-proxy-rotate-auth">Rotate Webhook Bearer Auth (opsional)</label>
            <input type="password" id="edit-proxy-rotate-auth" name="rotate_auth" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" />
            <p class="hint">Biarkan <code>****</code> untuk mempertahankan nilai tersimpan, atau kosongkan untuk menghapus.</p>
          </div>

          <fieldset class="field" style="border: none; padding: 0; margin-top: 1rem; margin-bottom: 1.25rem;">
            <legend style="display: flex; justify-content: space-between; align-items: center; width: 100%; margin-bottom: 0.4rem; font-size: 0.8rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text);">
              <span>Bound Provider Accounts (Akun Terhubung)</span>
              <div style="display: flex; gap: 0.4rem;">
                <button type="button" class="btn btn-xs btn-ghost" id="edit-select-all-bound" style="font-size: 0.75rem; padding: 0.15rem 0.4rem;">Pilih Semua</button>
                <button type="button" class="btn btn-xs btn-ghost" id="edit-deselect-all-bound" style="font-size: 0.75rem; padding: 0.15rem 0.4rem;">Lepas Semua</button>
              </div>
            </legend>
            <p class="hint" style="margin-top: 0; margin-bottom: 0.5rem; font-size: var(--text-xs); line-height: 1.45;">
              Centang akun yang akan memakai proxy pool ini. Akun yang tidak dicentang akan dilepaskan dari pool ini.
            </p>
            <div class="bound-accounts-container" style="max-height: 200px; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; border: var(--bw) solid var(--line); border-radius: var(--radius); background: var(--surface-2); padding: 0.35rem 0.5rem;">
              ${accountCheckboxesHtml}
            </div>
          </fieldset>

          <div class="modal-actions" style="margin-top: 1.25rem;">
            <button type="button" class="btn btn-ghost" data-close-modal="edit-proxy-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Simpan Perubahan</button>
          </div>
        </form>
      </div>
    </div>

    <!-- Modal Batch Import -->
    <div class="modal-backdrop" id="batch-import-modal" role="region" aria-labelledby="batch-import-title">
      <div class="modal" style="max-width: 540px;">
        <h3 id="batch-import-title" style="margin-bottom: 0.5rem;">Batch Import Proxies</h3>
        <p class="hint" style="margin-bottom: 1rem; font-size: 0.82rem; line-height: 1.5;">
          Tempel daftar proxy Anda, satu entri per baris. Baris kosong akan diabaikan dan proxy yang sudah ada dilewati otomatis.
        </p>
        <form action="/dashboard/proxies/import" method="POST">
          <div class="field" style="margin-bottom: 0.75rem;">
            <label for="batch-proxy-bulk" style="font-weight: 800; font-size: 0.8rem; color: var(--text); margin-bottom: 0.4rem; text-transform: uppercase; letter-spacing: 0.05em;">
              Daftar Proxy (satu per baris) <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="batch-proxy-bulk"
              name="bulk"
              class="textarea-mono"
              rows="8"
              placeholder="http://user:pass@127.0.0.1:7890&#10;10.0.0.1:3128&#10;10.0.0.2:3128:alice:secret"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
              style="min-height: 180px; padding: 0.75rem 0.85rem; line-height: 1.5; font-size: 0.82rem; background: #080808; border-color: var(--border);"
              required
            ></textarea>
          </div>

          <div style="padding: 0.65rem 0.85rem; border-radius: var(--radius); background: var(--surface-2); border: var(--bw) solid var(--border-subtle); font-size: var(--text-xs); color: var(--text-muted); line-height: 1.55;">
            <strong style="color: var(--text); font-size: var(--text-xs);">Format yang didukung:</strong><br />
            &bull; <code>http://user:pass@host:port</code> (atau tanpa auth <code>http://host:port</code>)<br />
            &bull; <code>host:port</code> (otomatis berskema <code>http://</code>)<br />
            &bull; <code>host:port:user:pass</code> (format standar daftar proxy)
          </div>

          <div class="modal-actions" style="margin-top: 1.25rem;">
            <button type="button" class="btn btn-ghost" data-close-modal="batch-import-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Import Proxy</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderProxiesPage(port = 20120, query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const content = renderProxyContent(query, currentLang);
  const extraScripts = `
<script>
  ${PROXIES_CLIENT_SCRIPT}
</script>
`;
  return renderLayout({
    title: currentLang === "en" ? "Proxy Pools" : "Pool Proxy",
    activeTab: "proxies",
    content,
    port,
    extraScripts,
    lang: currentLang,
  });
}
