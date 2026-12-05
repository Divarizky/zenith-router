import { escapeHtml } from "../../html.js";
import { isConnectionFullyCooledDown } from "../../../services/auth.js";
import { isConnectionExhausted } from "../../../services/quota.js";
import { maskProxyUrl } from "../../../services/proxyPools.js";
export function accountOrderCell(c, id, index, total) {
  const badge = `<div class="stamp-priority-index" title="Prioritas #${index + 1}">${index + 1}</div>`;
  if (total < 2) return `<div class="priority-controls" style="box-shadow:none;">${badge}</div>`;
  return `
    <div style="display: flex; align-items: center; gap: 8px;">
      <form action="/dashboard/providers/accounts/move" method="POST" class="priority-controls" style="margin: 0;">
        <input type="hidden" name="id" value="${escapeHtml(c.id)}" />
        <input type="hidden" name="provider" value="${id}" />
        <button type="submit" name="direction" value="up" class="p-arrow-btn" title="Naikkan prioritas" ${
          index === 0 ? "disabled" : ""
        }>&blacktriangle;</button>
        <button type="submit" name="direction" value="down" class="p-arrow-btn" title="Turunkan prioritas" ${
          index === total - 1 ? "disabled" : ""
        }>&blacktriangledown;</button>
      </form>
      ${badge}
    </div>`;
}

/**
 * Account row proxy cell: shows the effective binding plus an inline
 * form to rebind it at any time in a compact neobrutalist dropdown jack.
 */
export function accountProxyCell(c, id, pools) {
  const poolById = new Map(pools.map((p) => [p.id, p]));
  let labelText = "Langsung (Tanpa Proxy)";
  let isPool = false;
  if (c.proxy_pool_id) {
    const pool = poolById.get(c.proxy_pool_id);
    if (!pool) labelText = "Proxy Dihapus";
    else if (!pool.is_active) labelText = `Daftar: ${escapeHtml(pool.name)}`;
    else {
      labelText = `Daftar: ${escapeHtml(pool.name)}`;
      isPool = true;
    }
  } else if (c.proxy_url) {
    labelText = escapeHtml(maskProxyUrl(c.proxy_url));
  }

  return `
    <div class="strip-proxy-cell">
      <details class="proxy-jack-details">
        <summary class="proxy-jack-badge" title="Klik untuk mengganti proxy">
          <span class="proxy-jack-icon ${isPool ? "is-pool" : c.proxy_url ? "is-manual" : "is-direct"}">&#11041;</span>
          <span>${labelText}</span>
          <span style="font-size: 9px; margin-left: 2px;">&#9662;</span>
        </summary>
        <div class="proxy-jack-menu">
          <form action="/dashboard/providers/accounts/set-proxy" method="POST" class="account-proxy-form" style="margin: 0;">
            <input type="hidden" name="id" value="${escapeHtml(c.id)}" />
            <input type="hidden" name="provider" value="${id}" />
            <div class="proxy-jack-menu-title">Konfigurasi Proxy Jack</div>
            <select name="proxy_choice" class="search-cli-input" style="width: 100%; margin-bottom: 6px; font-size: 12px; padding: 5px 8px;">
              <option value="" ${!c.proxy_pool_id && !c.proxy_url ? "selected" : ""}>Langsung (Tanpa Proxy)</option>
              ${pools
                .map(
                  (p) =>
                    `<option value="pool:${p.id}" ${c.proxy_pool_id === p.id ? "selected" : ""}>Daftar: ${escapeHtml(p.name)}</option>`
                )
                .join("")}
              <option value="manual" ${!c.proxy_pool_id && c.proxy_url ? "selected" : ""}>Alamat manual…</option>
            </select>
            <input type="text" name="proxy_url" placeholder="http://user:pass@host:port" class="search-cli-input" style="width: 100%; margin-bottom: 8px; font-size: 12px; padding: 5px 8px;" value="${c.proxy_url ? escapeHtml(maskProxyUrl(c.proxy_url)) : ""}" />
            <button type="submit" class="btn-nb btn-nb-primary" style="width: 100%; justify-content: center; padding: 5px 10px; font-size: 11px;">Simpan Proxy</button>
          </form>
        </div>
      </details>
    </div>`;
}

/**
 * The identity the provider reported for this account at login time, so a
 * multi-account provider shows which Claude account is which.
 */
export function accountIdentityCell(c) {
  const creds = c.credentials || {};
  const parts = [];
  if (creds.account_email) parts.push(escapeHtml(creds.account_email));
  if (creds.organization_name) parts.push(escapeHtml(creds.organization_name));
  if (creds.organization_rate_limit_tier) parts.push(`tier ${escapeHtml(creds.organization_rate_limit_tier)}`);
  if (parts.length === 0) return "";
  return `<div class="hint" style="font-size: 11.5px; font-family: ui-monospace, monospace; margin-top: 2px;">${parts.join(" · ")}</div>`;
}

export function accountStatusTag(c) {
  if (c.is_active !== 1) return `<span class="tag-status tag-status-inactive">Nonaktif</span>`;
  if (isConnectionFullyCooledDown(c)) return `<span class="tag-status tag-status-cooldown">Cooldown</span>`;
  if (isConnectionExhausted(c)) return `<span class="tag-status tag-status-exhausted">Habis Kuota</span>`;
  return `<span class="tag-status tag-status-operational">Aktif</span>`;
}

export function renderSlotMeter(trafficAccount, cap) {
  const inFlight = trafficAccount?.inFlight || 0;
  const effectiveCap = trafficAccount?.cap || cap || 1;
  const displayUnits = Math.min(Math.max(effectiveCap, 1), 8);
  const units = [];
  for (let i = 0; i < displayUnits; i++) {
    units.push(`<span class="meter-unit ${i < inFlight ? "on" : ""}"></span>`);
  }
  const queueBadge = trafficAccount?.queue > 0 ? ` <span class="tag-fusion" style="background:#facc15;color:#000;margin-left:4px;">+${trafficAccount.queue}</span>` : "";
  return `
    <div class="strip-slot-meter" title="Request berjalan ${inFlight} dari batas ${effectiveCap}">
      <span>SLOT</span> <span class="slot-count">${inFlight}/${effectiveCap}</span>
      <div class="slot-meter-units">
        ${units.join("")}
      </div>
      ${queueBadge}
    </div>`;
}

export function renderAccountChannelStrip(c, index, total, id, p, proxyPools, trafficAccount, effectiveConcurrency) {
  const hidden = `<input type="hidden" name="id" value="${escapeHtml(c.id)}" /><input type="hidden" name="provider" value="${id}" />`;

  let keySnippet = "";
  if (c.credentials?.api_key) {
    const raw = String(c.credentials.api_key);
    keySnippet = raw.length > 12 ? `${escapeHtml(raw.slice(0, 8))}...${escapeHtml(raw.slice(-4))}` : "api_key";
  } else if (c.credentials?.access_token) {
    keySnippet = "access_token";
  } else {
    keySnippet = escapeHtml(c.auth_type || "auth");
  }

  const sessionForms = `
      <form action="/dashboard/providers/test-connection" method="POST" style="margin:0;display:inline;">
        ${hidden}
        <button type="submit" class="btn-nb" style="padding: 5px 12px; font-size: 11px;" title="Uji koneksi dan otentikasi akun ini">UJI</button>
      </form>`;

  const deleteForm = `
    <form action="/dashboard/providers/accounts/delete" method="POST" style="margin:0;display:inline;" data-confirm="Hapus akun ini dari daftar?">
      ${hidden}
      <button type="submit" class="btn-nb btn-nb-danger" style="padding: 5px 12px; font-size: 11px;">HAPUS</button>
    </form>`;

  return `
    <div class="account-channel-strip">
      <div class="strip-identity-left">
        ${accountOrderCell(c, id, index, total)}
        <div class="account-name-block">
          <h4 style="font-size: 14.5px; font-weight: 800; margin: 0;">${escapeHtml(c.name)}</h4>
          <div class="account-sub-key">
            <span>${keySnippet}</span> &middot; <span style="text-transform: uppercase;">${escapeHtml(c.auth_type)}</span>
            ${accountIdentityCell(c)}
          </div>
        </div>
      </div>

      ${accountProxyCell(c, id, proxyPools)}

      ${renderSlotMeter(trafficAccount, effectiveConcurrency)}

      <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
        ${accountStatusTag(c)}
      </div>

      <div class="strip-actions-group">
        ${sessionForms}
        ${deleteForm}
      </div>
    </div>`;
}

/**
 * Provider detail: accounts, models (built-in + custom) with enable/disable.
 * Returns null when the provider id is unknown.
 */
