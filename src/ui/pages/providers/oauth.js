import { getOAuthFlow } from "../../../services/oauth/providers.js";
import { hasLocalImport } from "../../../services/oauth/flows.js";
import { listProxyPools } from "../../../services/proxyPools.js";
import { escapeHtml } from "../../html.js";
import { keyLink } from "./helpers.js";

export const LOGIN_LABELS = {
  claude: "Login dengan Claude",
  codex: "Login dengan ChatGPT",
  cline: "Login dengan Cline",
  github: "Login dengan GitHub",
  kilocode: "Login dengan Kilo",
  kiro: "Login dengan AWS Builder ID",
  glm: "Login dengan Z.ai",
};

export const LOCAL_IMPORT = {
  kiro: { label: "Import dari Kiro IDE", hint: "Memakai login Kiro IDE (Google/GitHub/Builder ID) dari ~/.aws/sso/cache." },
  freebuff: {
    label: "Import dari Freebuff CLI",
    hint: "Memakai login CLI dari ~/.config/manicode/credentials.json. Belum login? Jalankan npm i -g freebuff, lalu freebuff.",
  },
  commandcode: {
    label: "Import dari Command Code CLI",
    hint: "Memakai API Key dari ~/.commandcode/auth.json. Belum login? Jalankan cmd login (atau cmdc login di Windows).",
  },
};

// What the manual-paste field holds, for providers whose login normally produces it.
export const MANUAL_TOKEN_LABELS = {
  claude: "OAuth Token atau API Key (sk-ant-api...)",
  glm: "API Key (Coding Plan)",
  github: "GitHub Token (gho_/ghu_)",
  freebuff: "Auth Token",
  commandcode: "API Key (user_...)",
};

export const REFRESHABLE = new Set(["claude", "codex", "cline", "kiro"]);

export const OAUTH_SCOPE_NOTICES = {
  claude: "Login memakai token Anthropic CLI yang memiliki scope <code>user:inference</code> dan <code>org:create_api_key</code>.",
};

/** Accounts for these providers come from a login, so they are stored as oauth. */
export function usesLogin(p) {
  return Boolean(getOAuthFlow(p.id) || hasLocalImport(p.id) || p.category === "oauth");
}

/** Inline script for the login buttons: start a flow, open the provider page, poll until saved. */
export function formatManualOAuthError(msg, isManualOnly) {
  if (!isManualOnly) return msg || "Gagal.";
  if (!msg || /Tidak menemukan code/i.test(msg)) {
    return "Masukkan kode dari Claude terlebih dahulu.";
  }
  if (/URL callback tidak valid/i.test(msg)) {
    return "Kode tidak valid.";
  }
  if (/Pastikan URL/i.test(msg) || /State tidak cocok/i.test(msg)) {
    return "Kode tidak cocok. Pastikan kode berasal dari login yang sama.";
  }
  if (/Sesi login/i.test(msg)) {
    return "Sesi login kedaluwarsa atau sudah selesai. Ulangi login untuk mendapatkan kode baru.";
  }
  return msg;
}

export const OAUTH_SCRIPT = `
<script>
(function () {
  var flowId = null, timer = null, pollMs = 2000, isManualOnly = false;
  var statusEl = document.getElementById('oauth-status');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return '&#' + ch.charCodeAt(0) + ';'; }); }
  function val(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function show(html, isError) { statusEl.hidden = false; statusEl.className = 'oauth-status' + (isError ? ' error' : ''); statusEl.innerHTML = html; }
  function post(url, data) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok && !j.error) j.error = 'HTTP ' + r.status; return j; }); });
  }
  function formatManualError(msg, manual) {
    if (!manual) return msg || 'Gagal.';
    if (!msg || /Tidak menemukan code/i.test(msg)) return 'Masukkan kode dari Claude terlebih dahulu.';
    if (/URL callback tidak valid/i.test(msg)) return 'Kode tidak valid.';
    if (/Pastikan URL/i.test(msg) || /State tidak cocok/i.test(msg)) return 'Kode tidak cocok. Pastikan kode berasal dari login yang sama.';
    if (/Sesi login/i.test(msg)) return 'Sesi login kedaluwarsa atau sudah selesai. Ulangi login untuk mendapatkan kode baru.';
    return msg;
  }
  function done() { location.href = location.pathname + '?notice=account_added'; }
  function schedule() { clearTimeout(timer); timer = setTimeout(tick, pollMs); }
  function tick() {
    if (!flowId) return;
    post('/dashboard/oauth/poll', { flowId: flowId }).then(function (r) {
      if (r.status === 'done') return done();
      if (r.status === 'error') { flowId = null; return show('Login gagal: ' + esc(r.error), true); }
      schedule();
    }).catch(schedule);
  }
  window.zrCopyAccount = function (form) { form.name.value = val('acct-name'); form.proxy_url.value = val('acct-proxy'); return true; };
  window.zrOAuthStart = function (provider) {
    window.zrOAuthCancel();
    // Open the tab inside the click so popup blockers allow it, then point it at the login page.
    var popup = window.open('about:blank', '_blank');
    show('Memulai login...');
    post('/dashboard/oauth/start', { provider: provider, name: val('acct-name'), proxy_url: val('acct-proxy') }).then(function (r) {
      if (r.error) { if (popup) popup.close(); return show(esc(r.error), true); }
      flowId = r.flowId;
      isManualOnly = r.manualOnly === true;
      var url = r.flowType === 'device_code' ? r.verificationUri : r.authUrl;
      if (popup) { popup.opener = null; popup.location.href = url; }
      var link = '<a href="' + esc(url) + '" target="_blank" rel="noopener">Buka halaman login</a>';
      if (r.flowType === 'device_code') {
        pollMs = Math.max(2, r.interval || 5) * 1000;
        show((r.userCode ? '<p>Masukkan kode ini di halaman login:</p><div class="device-code">' + esc(r.userCode) + '</div>' : '<p>Selesaikan login di tab yang terbuka.</p>') +
          '<p>' + link + '</p><p class="hint">Menunggu persetujuan...</p>');
      } else {
        pollMs = 2000;
        show((isManualOnly
            ? '<p>Buka tautan login di tab yang terbuka. ' + link + '</p><p>Setujui akses, salin kode yang ditampilkan Claude, tempelkan kode itu di kolom di bawah, lalu tekan Kirim.</p>'
            : '<p>Selesaikan login di tab yang terbuka. ' + link + '</p>' +
              (r.listening === false ? '<p>Port callback sedang dipakai aplikasi lain, jadi tempel URL callback secara manual.</p>'
                : '<p class="hint">Menunggu callback. Kalau browser tidak kembali ke Zenith Router, tempel URL callback atau kode di bawah.</p>')) +
          '<div class="field"><input id="oauth-manual" placeholder="' +
          (isManualOnly
            ? 'Tempel kode dari Claude di sini'
            : 'http://localhost:.../callback?code=... atau code#state') +
          '" autocomplete="off" /></div>' +
          '<button type="button" class="btn btn-sm" onclick="zrOAuthManual()">Kirim</button>' +
          '<p id="oauth-manual-error" class="hint" style="color: var(--danger); margin-top: 0.5rem;"></p>');
      }
      schedule();
    }).catch(function (e) { if (popup) popup.close(); show('Gagal memulai login: ' + esc(e.message), true); });
  };
  window.zrOAuthManual = function () {
    if (!flowId) return;
    var errEl = document.getElementById('oauth-manual-error');
    var raw = val('oauth-manual');
    if (isManualOnly && !raw) {
      errEl.textContent = formatManualError('', true);
      return;
    }
    post('/dashboard/oauth/manual', { flowId: flowId, input: raw }).then(function (r) {
      if (r.status === 'done') return done();
      errEl.textContent = formatManualError(r.error, isManualOnly);
    });
  };
  window.zrOAuthCancel = function () {
    if (flowId) post('/dashboard/oauth/cancel', { flowId: flowId });
    flowId = null;
    isManualOnly = false;
    clearTimeout(timer);
    statusEl.hidden = true;
  };
  // Alur login dibatalkan saat isi <main> diganti swap tanpa reload, karena
  // polling dan elemen status lama ikut terbuang.
  if (window.__zrSwapCleanups) {
    window.__zrSwapCleanups.push(function () { if (flowId) window.zrOAuthCancel(); });
  }
})();
</script>`;

export function renderAddAccountModal(p) {
  if (p.accountSource === "acp") return "";
  const id = escapeHtml(p.id);
  const title = `<h3>Add ${escapeHtml(p.name)} Account</h3>`;

  if (!usesLogin(p)) {
    return `
    <div class="modal-backdrop" id="add-account-modal">
      <div class="modal">
        ${title}
        <form action="/dashboard/providers/accounts/add" method="POST">
          <input type="hidden" name="provider" value="${id}" />
          <div class="field">
            <label for="name">Label Akun</label>
            <input type="text" id="name" name="name" placeholder="mis. Akun utama" required />
          </div>
          <div class="field">
            <label for="api_key">API Key</label>
            <input type="password" id="api_key" name="api_key" placeholder="Tempel API key..." required />
            ${p.keyUrl ? `<p class="hint">Belum punya key? ${keyLink(p)}</p>` : ""}
          </div>
          <div class="field">
            <label for="proxy_choice">Proxy</label>
            <select id="proxy_choice" name="proxy_choice">
              <option value="">Koneksi langsung</option>
              ${listProxyPools()
                .map((p) => `<option value="pool:${p.id}">${escapeHtml(p.name)}</option>`)
                .join("")}
              <option value="manual">Alamat manual…</option>
            </select>
            <input type="text" name="proxy_url" placeholder="http://user:pass@host:port" style="margin-top: 0.4rem;" />
            <p class="hint">Pilih proxy daftar, isi alamat manual, atau biarkan kosong untuk koneksi langsung. Daftar diprioritaskan di atas alamat manual.</p>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn" data-close-modal="add-account-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Tambah Akun</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  const login = getOAuthFlow(p.id)
    ? `<button type="button" class="btn btn-primary" onclick="zrOAuthStart('${id}')">${escapeHtml(LOGIN_LABELS[p.id] || "Masuk")}</button>`
    : "";
  const local = LOCAL_IMPORT[p.id];
  const importForm = local
    ? `<form action="/dashboard/providers/accounts/import-local" method="POST" onsubmit="return zrCopyAccount(this)">
            <input type="hidden" name="provider" value="${id}" />
            <input type="hidden" name="name" />
            <input type="hidden" name="proxy_url" />
            <button type="submit" class="btn">${escapeHtml(local.label)}</button>
          </form>
          <p class="hint">${escapeHtml(local.hint)}</p>`
    : "";
  const tokenLabel = MANUAL_TOKEN_LABELS[p.id] || "Access Token";

  return `
    <div class="modal-backdrop" id="add-account-modal">
      <div class="modal">
        ${title}
        <div class="field">
          <label for="acct-name">Label Akun (Opsional)</label>
          <input type="text" id="acct-name" placeholder="Default: email akun" />
        </div>
        <div class="field">
          <label for="acct-proxy">URL Proxy (Opsional)</label>
          <input type="text" id="acct-proxy" placeholder="http://127.0.0.1:7890" />
        </div>
        ${
          OAUTH_SCOPE_NOTICES[p.id]
            ? `<div class="notice" style="background: var(--bg-hover, #d4d4d4); border-left: 3px solid var(--warning, #fbbf24); padding: 0.5rem 0.75rem; font-size: 0.8rem; margin-bottom: 1rem; line-height: 1.4;">
                <span style="color: var(--text-muted, #2a2a2a);">${OAUTH_SCOPE_NOTICES[p.id]}</span>
              </div>`
            : ""
        }
        <div class="oauth-actions">
          ${login}
          ${importForm}
        </div>
        <div id="oauth-status" class="oauth-status" hidden></div>
        <details class="manual">
          <summary>Tempel token manual</summary>
          <form action="/dashboard/providers/accounts/add" method="POST" onsubmit="return zrCopyAccount(this)">
            <input type="hidden" name="provider" value="${id}" />
            <input type="hidden" name="name" />
            <input type="hidden" name="proxy_url" />
            <div class="field">
              <label for="api_key">${escapeHtml(tokenLabel)}</label>
              <input type="password" id="api_key" name="api_key" placeholder="Tempel token..." required />
              ${p.keyUrl ? `<p class="hint">Belum punya key? ${keyLink(p)}</p>` : ""}
            </div>
            ${
              REFRESHABLE.has(p.id)
                ? `<div class="field">
              <label for="refresh_token">Refresh Token (Opsional)</label>
              <input type="password" id="refresh_token" name="refresh_token" placeholder="Agar token diperpanjang otomatis" />
            </div>`
                : ""
            }
            <button type="submit" class="btn btn-sm">Simpan Token</button>
          </form>
        </details>
        <div class="modal-actions">
          <button type="button" class="btn" data-close-modal="add-account-modal" onclick="zrOAuthCancel()">Tutup</button>
        </div>
      </div>
    </div>
    ${OAUTH_SCRIPT}`;
}
