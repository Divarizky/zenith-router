import {
  cancelAntigravityAcpLogin,
  getAntigravityAcpLoginBinding,
  getAntigravityAcpLoginStatus,
  startAntigravityAcpLogin,
  submitAntigravityAcpLogin,
} from "../../services/antigravityAcp/login.js";
import {
  listAntigravityAcpProfiles,
  removeAntigravityAcpAccount,
  renameAntigravityAcpAccount,
} from "../../services/antigravityAcp/profiles.js";
import { inspectAntigravityAcpAccountQuota } from "../../services/antigravityAcp/quota.js";
import { isValidAccountId } from "../../services/antigravityAcp/accounts.js";
import { setActiveAntigravityAcpAccount, setAutoSwitch, getLastAntigravityAcpSwitch, isAutoSwitchEnabled, resolveActiveAccount } from "../../services/antigravityAcp/policy.js";
import { isAntigravityAcpEnabled, setAntigravityAcpEnabled } from "../../services/antigravityAcp/profiles.js";
import { escapeHtml } from "../html.js";
import { t } from "../i18n/index.js";

const BACK = "/dashboard/providers/antigravity-acp";
const STATUS_KEYS = { ready: "status_ready", needs_login: "status_needs_login", limited: "status_limited", unavailable: "status_unavailable" };

function statusFor(code) {
  if (code === "login_busy") return 409;
  if (code === "login_attempt_invalid") return 404;
  if (code === "invalid_authorization_code" || code === "login_callback_failed" || code === "login_attempt_used") return 400;
  return 502;
}

async function input(c) {
  const contentType = (c.req.header("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (contentType === "application/json") return c.req.json().catch(() => ({}));
  return c.req.parseBody().catch(() => ({}));
}

function binding(c) {
  return getAntigravityAcpLoginBinding(c.req);
}

export async function handleAgyLoginStart(c) {
  const body = await input(c);
  const result = await startAntigravityAcpLogin(binding(c), typeof body.accountId === "string" ? body.accountId : "");
  if (!result.ok) return c.json({ ok: false, error: result.code }, statusFor(result.code));
  return c.json({ ok: true, attemptId: result.attemptId, authorizationUrl: result.authorizationUrl, expiresIn: result.expiresIn, callback: result.callback || null }, 202);
}

export async function handleAgyLoginSubmit(c) {
  const body = await input(c);
  const result = await submitAntigravityAcpLogin({
    attemptId: typeof body.attemptId === "string" ? body.attemptId : String(body.attemptId || ""),
    code: typeof body.code === "string" ? body.code : "",
    binding: binding(c),
  });
  if (!result.ok) return c.json({ ok: false, error: result.code }, statusFor(result.code));
  return c.json({ ok: true, status: result.status, added: result.added });
}

export async function handleAgyLoginStatus(c) {
  const body = await input(c);
  const result = getAntigravityAcpLoginStatus({
    attemptId: typeof body.attemptId === "string" ? body.attemptId : String(body.attemptId || ""),
    binding: binding(c),
  });
  if (!result.ok) return c.json({ ok: false, error: result.code }, statusFor(result.code));
  return c.json({ ok: true, status: result.status, error: result.error });
}

export async function handleAgyLoginCancel(c) {
  const body = await input(c);
  const result = cancelAntigravityAcpLogin({
    attemptId: typeof body.attemptId === "string" ? body.attemptId : String(body.attemptId || ""),
    binding: binding(c),
  });
  if (!result.ok) return c.json({ ok: false, error: result.code }, statusFor(result.code));
  return c.json({ ok: true, status: result.status });
}

export async function handleAgyAccountRename(c) {
  const body = await input(c);
  const result = renameAntigravityAcpAccount(typeof body.id === "string" ? body.id : "", typeof body.name === "string" ? body.name : "");
  const code = result.ok ? "renamed" : result.reason === "invalid_name" || result.reason === "duplicate_name" ? "err_name" : "err_generic";
  return c.redirect(`${BACK}?acp_notice=${code}`);
}

export async function handleAgyAccountRemove(c) {
  const body = await input(c);
  const result = await removeAntigravityAcpAccount(typeof body.id === "string" ? body.id : "");
  const code = result.ok ? "removed" : result.reason === "account_busy" ? "err_busy" : "err_generic";
  return c.redirect(`${BACK}?acp_notice=${code}`);
}

const checkedAt = new Map();
export async function handleAgyAccountCheckQuota(c) {
  const body = await input(c);
  const id = typeof body.id === "string" ? body.id : "";
  if (!isValidAccountId(id)) return c.redirect(`${BACK}?acp_notice=err_generic`);
  if (Date.now() - (checkedAt.get(id) || 0) < 30000) return c.redirect(`${BACK}?acp_notice=err_rate`);
  checkedAt.set(id, Date.now());
  try {
    const result = await inspectAntigravityAcpAccountQuota(id, { mode: "both", force: true });
    return c.redirect(`${BACK}?acp_notice=${result?.status === "unknown" ? "err_generic" : "quota_checked"}`);
  } catch (err) { console.error(`[zenith] ACP Quota inspect failed for ${id}:`, err.message); }
  return c.redirect(`${BACK}?acp_notice=err_generic`);
}
export async function handleAgyAccountActivate(c) {
  const body = await input(c);
  const id = typeof body.id === "string" ? body.id : "";
  if (!isValidAccountId(id)) return c.redirect(`${BACK}?acp_notice=err_generic`);
  return c.redirect(`${BACK}?acp_notice=${setActiveAntigravityAcpAccount(id) ? "activated" : "err_generic"}`);
}
export async function handleAgyAccountRefreshModels(c) {
  const body = await input(c); const id = typeof body.id === "string" ? body.id : "";
  if (!isValidAccountId(id)) return c.redirect(`${BACK}?acp_notice=err_generic`);
  try {
    const result = await inspectAntigravityAcpAccountQuota(id, { mode: "models", force: true });
    return c.redirect(`${BACK}?acp_notice=${result?.status === "unknown" ? "err_generic" : "models_refreshed"}`);
  } catch (err) { console.error(`[zenith] ACP model refresh failed for ${id}:`, err.message); return c.redirect(`${BACK}?acp_notice=err_generic`); }
}
export async function handleAgyAcpPolicy(c) {
  const body = await input(c);
  const enabled = body.enabled === "true" || body.enabled === "on";
  const autoSwitch = body.auto_switch === "true" || body.auto_switch === "on";
  if (body.active_id && !setActiveAntigravityAcpAccount(String(body.active_id))) return c.redirect(`${BACK}?acp_notice=err_generic`);
  if (autoSwitch && !(body.tos_ack === "true" || body.tos_ack === "on")) return c.redirect(`${BACK}?acp_notice=err_tos_ack`);
  if (!setAntigravityAcpEnabled(enabled) || !setAutoSwitch(autoSwitch, { acknowledged: autoSwitch && (body.tos_ack === "true" || body.tos_ack === "on") })) return c.redirect(`${BACK}?acp_notice=err_generic`);
  return c.redirect(`${BACK}?acp_notice=policy_saved`);
}

const NOTICE_CODES = new Set(["added", "relogin", "removed", "renamed", "quota_checked", "activated", "models_refreshed", "policy_saved", "err_tos_ack", "err_rate", "err_name", "err_busy", "err_generic"]);

const LOGIN_SCRIPT = String.raw`
<script>
(function () {
  var attemptId = null, popup = null;
  function post(url, data) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().catch(function () { return { error: 'x' }; }); });
  }
  function box() { return document.getElementById('agy-acp-login'); }
  function msg(text) { var el = document.getElementById('agy-acp-login-msg'); if (el) el.textContent = text; }
  window.zrAgyAcpLogin = function (id, btn) {
    var t = btn.dataset;
    window.zrAgyAcpCancel();
    popup = window.open('about:blank', '_blank');
    post('/dashboard/providers/antigravity-acp/login/start', id ? { accountId: id } : {}).then(function (r) {
      if (r.error || !r.attemptId) { if (popup) popup.close(); popup = null; return alert(t.failed); }
      attemptId = r.attemptId;
      if (popup) popup.location = r.authorizationUrl;
      box().hidden = false;
      var b = box(); b.innerHTML = '';
      function el(tag, props) { var e = document.createElement(tag); Object.keys(props || {}).forEach(function (k) { e[k] = props[k]; }); return e; }
      var link = el('a', { className: 'btn-nb', target: '_blank', rel: 'noopener', href: r.authorizationUrl, textContent: t.open });
      var hint = el('p', { className: 'hint', textContent: r.callback ? t.hint : t.hintCode });
      var input = el('input', { id: 'agy-acp-code', type: 'text', autocomplete: 'off', className: 'search-cli-input', placeholder: t.placeholder });
      var submit = el('button', { type: 'button', className: 'btn-nb', id: 'agy-acp-submit', textContent: t.submit });
      var cancel = el('button', { type: 'button', className: 'btn-nb', id: 'agy-acp-cancel', textContent: t.cancel });
      var note = el('span', { id: 'agy-acp-login-msg', className: 'hint', textContent: t.waiting });
      [link, hint, input, submit, cancel, note].forEach(function (n) { b.appendChild(n); });
      var myAttempt = attemptId;
      var poll = setInterval(function () {
        if (attemptId !== myAttempt) return clearInterval(poll);
        post('/dashboard/providers/antigravity-acp/login/status', { attemptId: myAttempt }).then(function (j) {
          if (attemptId !== myAttempt) return;
          if (j.status === 'ready') { clearInterval(poll); attemptId = null; location.assign(location.pathname + '?acp_notice=added'); }
          else if (j.error || j.status === 'failed' || j.status === 'cancelled') { clearInterval(poll); msg(t.failed); }
        }).catch(function () {});
      }, 2000);
      cancel.onclick = function () { clearInterval(poll); window.zrAgyAcpCancel(); };
      submit.onclick = function () {
        var code = input.value.trim();
        if (!code) return;
        submit.disabled = true;
        post('/dashboard/providers/antigravity-acp/login/submit', { attemptId: attemptId, code: code }).then(function (j) {
          if (j.status === 'ready') { clearInterval(poll); attemptId = null; return location.assign(location.pathname + '?acp_notice=' + (j.added ? 'added' : 'relogin')); }
          msg(j.error === 'invalid_authorization_code' ? t.invalid : j.error === 'login_callback_failed' ? t.callbackFailed : t.failed);
          submit.disabled = false;
        }).catch(function () { msg(t.failed); submit.disabled = false; });
      };
    }).catch(function () { if (popup) popup.close(); popup = null; alert(t.failed); });
  };
  window.zrAgyAcpCancel = function () {
    if (attemptId) post('/dashboard/providers/antigravity-acp/login/cancel', { attemptId: attemptId }).catch(function () {});
    attemptId = null;
    if (popup && !popup.closed) popup.close();
    popup = null;
    var loginBox = box(); if (loginBox) { loginBox.innerHTML = ''; loginBox.hidden = true; }
  };
  if (window.__zrSwapCleanups) window.__zrSwapCleanups.push(function () { window.zrAgyAcpCancel(); });
})();
</script>`;

export function renderAgyAuthChannels({ accounts = listAntigravityAcpProfiles(), active, lang, notice } = {}) {
  const tr = (key) => t(`agyAcp.${key}`, {}, lang);
  const loginAttrs = `data-open="${escapeHtml(tr("open_login"))}" data-hint="${escapeHtml(tr("login_hint"))}" data-hint-code="${escapeHtml(tr("login_hint_code"))}" data-cancel="${escapeHtml(tr("cancel"))}" data-waiting="${escapeHtml(tr("login_waiting"))}" data-callback-failed="${escapeHtml(tr("callback_failed"))}" data-failed="${escapeHtml(tr("login_failed"))}" data-invalid="${escapeHtml(tr("invalid_code"))}" data-placeholder="${escapeHtml(tr("code_placeholder"))}" data-submit="${escapeHtml(tr("submit_code"))}"`;
  const bucketRow = (account, key, label) => {
    const windows = (account.quota?.windows || []).filter((w) => w.groupKey === key);
    const reset = account.buckets?.[key];
    return `<div><strong>${escapeHtml(label)}</strong> ${windows.map((w) => `${escapeHtml(w.bucket)} <progress max="100" value="${Math.max(0, Math.min(100, w.remainingPercent))}"></progress> ${Math.round(w.remainingPercent)}%`).join(" · ") || "—"}${reset ? ` <b>LIMITED s/d ${escapeHtml(new Date(reset).toISOString())}</b>` : ""}</div>`;
  };
  const rows = accounts.map((account) => {
    const status = STATUS_KEYS[account.status] ? account.status : "unavailable";
    return `<article class="acp-worker-row" style="display:grid;gap:10px;padding:14px;border-bottom:1px solid var(--border);">
      <header style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><strong>${escapeHtml(account.name)}</strong> <span>${escapeHtml(tr(STATUS_KEYS[status]))} · ${escapeHtml(account.quota?.planType || "—")} · ${account.modelCount || 0} models · ${account.catalogSyncedAt ? escapeHtml(new Date(account.catalogSyncedAt).toISOString()) : "PENDING"}</span>
      ${account.active ? `<b>[${escapeHtml(tr("active")).toUpperCase()}]</b>` : `<form action="${BACK}/accounts/activate" method="POST"><input type="hidden" name="id" value="${escapeHtml(account.id)}"><button class="btn-nb">${escapeHtml(tr("set_active"))}</button></form>`}
      <form action="${BACK}/accounts/check-quota" method="POST"><input type="hidden" name="id" value="${escapeHtml(account.id)}"><button class="btn-nb">[↻ ${escapeHtml(tr("check_quota"))}]</button></form>
      <form action="${BACK}/accounts/refresh-models" method="POST"><input type="hidden" name="id" value="${escapeHtml(account.id)}"><button class="btn-nb">[↻ ${escapeHtml(tr("refresh_models"))}]</button></form></header>
      ${bucketRow(account, "gemini", tr("bucket_gemini"))}${bucketRow(account, "claude_gpt", tr("bucket_claude_gpt"))}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><form action="${BACK}/accounts/rename" method="POST"><input type="hidden" name="id" value="${escapeHtml(account.id)}"><input name="name" value="${escapeHtml(account.name)}" maxlength="40" required><button class="btn-nb">${escapeHtml(tr("rename"))}</button></form>
      <button class="btn-nb" ${loginAttrs} onclick="zrAgyAcpLogin('${escapeHtml(account.id)}', this)">${escapeHtml(tr("login"))}</button>
      <form action="${BACK}/accounts/remove" method="POST" data-confirm="${escapeHtml(tr("remove_confirm"))}"><input type="hidden" name="id" value="${escapeHtml(account.id)}"><button class="btn-nb">${escapeHtml(tr("remove"))}</button></form></div></article>`;
  }).join("") || `<p class="hint">${escapeHtml(tr("empty"))}</p>`;
  const noticeKey = NOTICE_CODES.has(notice) ? notice : null;
  return `<div class="card channel-strips-card" id="akun"><div class="block-header-strip"><div class="block-header-title">AUTH CHANNELS (${accounts.length})</div><div class="block-header-sub">STICKY ACTIVE</div></div>${noticeKey ? `<p class="hint">${escapeHtml(tr(noticeKey))}</p>` : ""}${rows}<div id="agy-acp-login" hidden></div><button type="button" class="btn-nb" ${loginAttrs} onclick="zrAgyAcpLogin('', this)">${escapeHtml(tr("add_via_agy"))}</button></div>${LOGIN_SCRIPT}`;
}

export function renderAgyAcpControls({ enabled = false, autoSwitch = false, lastSwitch = null, accounts = listAntigravityAcpProfiles(), lang } = {}) {
  const tr = (key) => t(`agyAcp.${key}`, {}, lang);
  const selected = resolveActiveAccount()?.id;
  const switchText = lastSwitch ? `${lastSwitch.from} → ${lastSwitch.to} · ${lastSwitch.bucket || "—"} · ${new Date(lastSwitch.at).toISOString().slice(0, 19).replace("T", " ")} UTC` : "—";
  return `<div class="card channel-strips-card" id="kebijakan-acp">
    <div class="hw-screw screw-tl"></div>
    <div class="hw-screw screw-tr"></div>
    <div class="hw-screw screw-bl"></div>
    <div class="hw-screw screw-br"></div>
    <div class="block-header-strip">
      <div class="block-header-title">
        <span>KEBIJAKAN STICKY ACTIVE &amp; ANTI-TOS</span>
        <span class="badge-tag">${enabled ? "ENABLED" : "DISABLED"}</span>
        ${autoSwitch ? '<span class="badge-tag" style="background:#facc15;color:#000;">AUTO-SWITCH</span>' : ""}
      </div>
      <div class="block-header-sub">ROUTING POLICY</div>
    </div>
    <div style="padding: 16px 20px;">
      <form action="${BACK}/policy" method="POST" style="margin: 0; display: grid; gap: 14px;">
        <div style="display: grid; gap: 6px;">
          <label for="acp-active-id" style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 800; text-transform: uppercase; color: var(--pd-label, #a1a1aa); letter-spacing: 0.05em;">
            ${escapeHtml(tr("active"))}
          </label>
          <select id="acp-active-id" name="active_id" class="search-cli-input" style="width: 100%; max-width: 480px;">
            ${accounts.filter(a => a.enabled).map(a => `<option value="${escapeHtml(a.id)}" ${a.id === selected ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}
          </select>
        </div>

        <div style="display: grid; gap: 10px;">
          <label style="display: inline-flex; align-items: center; gap: 10px; cursor: pointer; user-select: none; text-align: left;">
            <input type="checkbox" name="enabled" value="true" class="nb-check" ${enabled ? "checked" : ""} />
            <span style="font-size: 13px; font-weight: 600; color: var(--pd-text, #f4f4f6);">${escapeHtml(tr("enable"))}</span>
          </label>

          <label style="display: inline-flex; align-items: center; gap: 10px; cursor: pointer; user-select: none; text-align: left;">
            <input type="checkbox" name="auto_switch" value="true" class="nb-check" ${autoSwitch ? "checked" : ""} />
            <span style="font-size: 13px; font-weight: 600; color: var(--pd-text, #f4f4f6);">${escapeHtml(tr("auto_switch"))}</span>
          </label>
        </div>

        <div style="border: 1.5px dashed #facc15; background: rgba(250, 204, 21, 0.08); padding: 10px 14px; font-size: 11.5px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; line-height: 1.5; color: var(--pd-text, #f4f4f6);">
          <div style="font-weight: 800; color: #facc15; margin-bottom: 4px;">&#9888; PERINGATAN KEBIJAKAN TOS</div>
          <div>${escapeHtml(tr("auto_switch_warning"))}</div>
        </div>

        <label style="display: inline-flex; align-items: center; gap: 10px; cursor: pointer; user-select: none; text-align: left;">
          <input type="checkbox" name="tos_ack" value="true" class="nb-check" />
          <span style="font-size: 12px; font-weight: 700; color: var(--pd-text, #f4f4f6);">${escapeHtml(tr("tos_ack"))}</span>
        </label>

        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; color: var(--pd-label, #a1a1aa);">
          <span>${escapeHtml(tr("last_switch"))}:</span>
          <span class="pill pill-muted" style="border-radius: 0; font-family: inherit; font-size: 11px; font-weight: 700;">${escapeHtml(switchText)}</span>
        </div>

        <div>
          <button type="submit" class="btn-nb btn-nb-concurrency" style="padding: 8px 18px; font-size: 12px; font-weight: 800; text-transform: uppercase;">
            SIMPAN KEBIJAKAN
          </button>
        </div>
      </form>
    </div>
  </div>`;
}
