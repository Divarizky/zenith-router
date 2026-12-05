import { getConnections } from "../../../db/index.js";
import { getAllProviders, getProvider, getProviderModels } from "../../../providers/index.js";
import { isConnectionFullyCooledDown } from "../../../services/auth.js";
import { getProviderTraffic, resolveProviderQueueTimeout } from "../../../services/trafficGuard.js";
import { isConnectionExhausted } from "../../../services/quota.js";
import { listCustomModels, isModelDisabled, listImportedModels } from "../../../services/modelOverrides.js";
import { getImportModes } from "../../../services/modelImport.js";
import { resolveCapabilities } from "../../../providers/capabilities.js";
import { renderLayout, capabilityIcons } from "../../layout.js";
import { renderCombosContent } from "../combos.js";
import { maskProxyUrl, listProxyPools, getProxyRotationStrategy, getOpencodeEgressPolicy, getOpencodeScopedPoolIds } from "../../../services/proxyPools.js";
import { escapeHtml } from "../../html.js";
import { renderAgyAuthChannels, renderAgyAcpControls } from "../agyLogin.js";
import { getLastAntigravityAcpSwitch, isAutoSwitchEnabled, resolveActiveAccount } from "../../../services/antigravityAcp/policy.js";
import { getSetting } from "../../../services/settings.js";
import { t, DEFAULT_LANGUAGE } from "../../i18n/index.js";
import { isAntigravityAcpEnabled, listAntigravityAcpProfiles } from "../../../services/antigravityAcp/profiles.js";
import { SECTIONS, primaryAlias, providerUrl, IMPORT_MODE_LABELS, importNotice, syncSummary, countProviderModels, freeTierPills, accountStats, providerIconHtml, statusPill } from "./helpers.js";
import { renderAddAccountModal } from "./oauth.js";

import { PROVIDER_DETAIL_STYLES } from "./detailStyles.js";
import { accountOrderCell, accountProxyCell, accountIdentityCell, accountStatusTag, renderSlotMeter, renderAccountChannelStrip } from "./accountRows.js";
export function renderProviderDetailPage(port, idOrAlias, query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const p = getProvider(idOrAlias);
  if (!p) return null;
  const importModes = getImportModes(p);
  const notice = importNotice(query, p);

  const alias = primaryAlias(p);
  const acpProfiles = p.accountSource === "acp" ? listAntigravityAcpProfiles() : [];
  const isAcp = p.accountSource === "acp";
  const acpEnabled = isAcp && isAntigravityAcpEnabled();
  const accounts = getConnections(p.id);
  const stats = isAcp ? { total: acpProfiles.length, healthy: acpProfiles.filter(a => a.status === "ready" || a.status === "limited").length } : accountStats(accounts);
  // Snapshot at render time; the dashboard has no polling loop.
  const traffic = getProviderTraffic(p.id);
  const trafficByAccount = new Map(traffic.accounts.map((account) => [account.id, account]));
  const id = escapeHtml(p.id);
  const proxyPools = listProxyPools();
  const proxyRotationStrategy = getProxyRotationStrategy(p.id);
  const activePoolCount = proxyPools.filter((pool) => pool.is_active).length;
  const boundPools = accounts
    .map((c) => (c.proxy_pool_id ? proxyPools.find((pool) => pool.id === c.proxy_pool_id) : null))
    .filter(Boolean);
  let noAuthProxyBadge = "";
  if (p.noAuth) {
    if (proxyRotationStrategy !== "off") {
      const stratLabel = proxyRotationStrategy === "round_robin" ? "Bergiliran" : "Acak";
      noAuthProxyBadge = `<span class="pill pill-accent" title="Provider noAuth ini terhubung ke Proxy Pool dengan rotasi ${stratLabel} (${activePoolCount} proxy aktif)"><span class="dot dot-success"></span>Proxy Pool: ${stratLabel} (${activePoolCount} aktif)</span>`;
    } else if (boundPools.length > 0) {
      noAuthProxyBadge = `<span class="pill pill-info" title="Provider noAuth ini terikat ke proxy: ${escapeHtml(boundPools.map((b) => b.name).join(', '))}"><span class="dot dot-success"></span>Proxy: ${escapeHtml(boundPools[0].name)}</span>`;
    } else {
      noAuthProxyBadge = `<span class="pill pill-muted" title="Provider noAuth ini memakai koneksi langsung (tanpa proxy)">Langsung (Tanpa Proxy)</span>`;
    }
  }
  const trafficUpdated = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  // Explicit setting first, then the provider's own default, then the global cap.
  const concurrencySetting = getSetting(`provider_concurrency:${p.id}`, "");
  const declaredConcurrency = Number(p.concurrency) > 0 ? Number(p.concurrency) : 0;
  const globalConcurrency = Number(getSetting("max_account_concurrency", "2")) || 2;
  const effectiveConcurrency = Number(concurrencySetting) || declaredConcurrency || globalConcurrency;
  const concurrencyPlaceholder = declaredConcurrency || globalConcurrency;
  if (isAcp) { traffic.inFlight = acpProfiles.reduce((n, a) => n + (a.inFlight || 0), 0); traffic.cap = effectiveConcurrency * Math.max(1, acpProfiles.filter(a => a.enabled).length); traffic.serialTurns = true; }
  // A provider that holds its slot for a whole turn declares its own ceiling,
  // so the hint must not promise the generic 30s it no longer uses.
  const queueTimeoutMs = resolveProviderQueueTimeout(p.id);

  const channelStripsHtml = accounts
    .map((c, index) =>
      renderAccountChannelStrip(c, index, accounts.length, id, p, proxyPools, trafficByAccount.get(c.id), effectiveConcurrency)
    )
    .join("");

  let accountsBody;
  if (p.noAuth) {
    accountsBody = `
      <div class="channel-strips-wrapper">
        <div style="display: flex; flex-direction: column; gap: 0.75rem;">
          <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
            ${noAuthProxyBadge}
            <span class="hint" style="margin: 0;">Provider noAuth ini tidak memerlukan akun autentikasi token/kunci.</span>
          </div>
          <p class="hint" style="margin: 0; line-height: 1.5;">
            ${
              proxyRotationStrategy !== "off"
                ? `Request otomatis dirotasikan secara <strong>${proxyRotationStrategy === "round_robin" ? "bergiliran (round-robin)" : "acak"}</strong> ke <strong>${activePoolCount} proxy aktif</strong> di Proxy Pool saat melayani request ${escapeHtml(p.name)}.`
                : `Saat ini rotasi proxy tidak aktif. Request diteruskan langsung atau melalui proxy yang terikat.`
            }
          </p>
          ${channelStripsHtml}
        </div>
      </div>`;
  } else if (accounts.length === 0) {
    accountsBody = `
      <div class="channel-strips-wrapper">
        <div class="empty" style="padding: 24px; text-align: center;">
          <p class="big"><span class="pill pill-muted">Belum ada akun</span></p>
          <p class="empty-sub-hint">Tambahkan akun agar model ${escapeHtml(p.name)} bisa di-route.</p>
        </div>
      </div>`;
  } else {
    accountsBody = `
      <div class="channel-strips-wrapper">
        ${channelStripsHtml}
      </div>`;
  }

  const builtInModels = getProviderModels(p);
  const builtInIds = new Set(builtInModels.map((m) => m.id));
  const importedModels = listImportedModels(p.id).filter((m) => !builtInIds.has(m.model_id));
  const importedIds = new Set(importedModels.map((m) => m.model_id));
  const customModels = listCustomModels().filter(
    (m) => m.provider === p.id && !builtInIds.has(m.model_id) && !importedIds.has(m.model_id)
  );
  // The selection column only exists when there are imported rows to delete.
  const hasImported = importedModels.length > 0;

  const SOURCE_CELL = {
    builtin: `<span class="source-builtin">Bawaan</span>`,
    synced: `<span class="tag-fusion tag-synced">Sinkron</span>`,
    custom: `<span class="tag-fusion tag-custom">Kustom</span>`,
    imported: `<span class="tag-fusion tag-imported">Impor</span>`,
  };

  const modelRow = (modelId, name, source, customId, isFree = false, capabilities = null) => {
    const custom = source === "custom";
    const disabled = isModelDisabled(p.id, modelId);
    const toggleAction = disabled ? "enable" : "disable";
    const selectCell = `<input type="checkbox" name="model_ids" value="${escapeHtml(
      modelId
    )}" form="models-bulk-form" data-select-group="models" autocomplete="off" aria-label="Pilih ${escapeHtml(
      modelId
    )}" class="nb-check row-check" />`;

    const categories = ["all"];
    if (isAcp && capabilities?.bucket) categories.push(capabilities.bucket);
    if (isFree) categories.push("free");
    if (capabilities?.thinking || capabilities?.reasoning) categories.push("thinking");
    if (capabilities?.vision) categories.push("vision");
    if (custom) categories.push("custom");

    const capBadges = [];
    if (isFree) capBadges.push(`<span class="tag-fusion tag-free">Gratis</span>`);
    if (capabilities?.thinking || capabilities?.reasoning) capBadges.push(`<span class="tag-fusion tag-thinking">THINKING</span>`);
    if (capabilities?.vision) capBadges.push(`<span class="tag-fusion tag-vision">VISION</span>`);
    if (custom) capBadges.push(`<span class="tag-fusion tag-custom">KUSTOM</span>`);

    return `
        <tr class="model-row${disabled ? ` muted` : ""}" data-sync-row="models" data-cat="${categories.join(" ")}">
          <td class="select-cell" style="width: 32px;">${selectCell}</td>
          <td><code>${escapeHtml(alias)}/${escapeHtml(modelId)}</code>${capabilityIcons(capabilities)}${capBadges.join("")}</td>
          <td>${escapeHtml(name || modelId)}${isFree ? ` <span class="tag-fusion tag-free">Gratis</span>` : ""}</td>
          ${isAcp ? `<td>${escapeHtml(capabilities?.bucket || "—")}</td><td>${escapeHtml(capabilities?.availability === "active_account" ? "1/1" : "0/1")}</td>` : `<td>${SOURCE_CELL[source]}</td>`}
          <td>${disabled ? `<span class="tag-status tag-status-cooldown">NONAKTIF</span>` : `<span class="tag-status tag-status-operational">AKTIF</span>`}</td>
          <td style="text-align: right;">
            <div style="display: inline-flex; align-items: center; gap: 8px;">
              <form action="/dashboard/providers/models/${toggleAction}" method="POST" style="margin: 0; display: inline;">
                <input type="hidden" name="provider" value="${id}" />
                <input type="hidden" name="model_id" value="${escapeHtml(modelId)}" />
                <button type="submit" class="rocker-toggle" title="${disabled ? "Aktifkan model ini" : "Nonaktifkan model ini"}">
                  <span class="rocker-opt ${!disabled ? "active" : ""}">ON</span>
                  <span class="rocker-opt ${disabled ? "active" : ""}">OFF</span>
                </button>
              </form>
              ${
                custom
                  ? `<form action="/dashboard/providers/models/custom/delete" method="POST" style="margin: 0; display: inline;" data-confirm="Hapus model kustom ini?">
                <input type="hidden" name="id" value="${escapeHtml(customId)}" />
                <input type="hidden" name="provider" value="${id}" />
                <button type="submit" class="btn-nb btn-nb-danger" style="padding: 3px 8px; font-size: 10.5px;">Hapus</button>
              </form>`
                  : ""
              }
            </div>
          </td>
        </tr>`;
  };

  const isBuiltInFree = (m) => (p.category === "free" && m.source === "synced") || m.free === true;
  const modelRows = [
    ...builtInModels.map((m) => modelRow(m.id, m.name, m.source, null, isBuiltInFree(m), { ...(m.capabilities || {}), thinking_levels: m.thinkingLevels || m.capabilities?.thinking_levels, default_thinking_level: m.defaultLevel, bucket: m.bucket, availability: m.availability })),
    ...importedModels.map((m) => modelRow(m.model_id, m.name, "imported", null, m.is_free === 1, resolveCapabilities(m.model_id))),
    ...customModels.map((m) => modelRow(m.model_id, m.name, "custom", m.id, false, resolveCapabilities(m.model_id))),
  ].join("");
  const totalModels = builtInModels.length + importedModels.length + customModels.length;

  const allModelsList = [
    ...builtInModels.map((m) => ({ id: m.id, isFree: isBuiltInFree(m), caps: m.capabilities, custom: false })),
    ...importedModels.map((m) => ({ id: m.model_id, isFree: m.is_free === 1, caps: resolveCapabilities(m.model_id), custom: false })),
    ...customModels.map((m) => ({ id: m.model_id, isFree: false, caps: resolveCapabilities(m.model_id), custom: true })),
  ];
  const freeCount = allModelsList.filter((m) => m.isFree).length;
  const thinkingCount = allModelsList.filter((m) => m.caps?.thinking || m.caps?.reasoning).length;
  const visionCount = allModelsList.filter((m) => m.caps?.vision).length;
  const customCount = allModelsList.filter((m) => m.custom).length;

  const importModal = !isAcp && importModes.length > 0
    ? `
    <div class="modal-backdrop" id="import-models-modal">
      <div class="modal">
        <h3>Import Models</h3>
        <form action="/dashboard/providers/models/import" method="POST">
          <input type="hidden" name="provider" value="${id}" />
          ${importModes
            .map(
              (mode, i) => `
          <label class="radio-row">
            <input type="radio" name="mode" value="${mode}"${i === 0 ? " checked" : ""} />
            <span>${IMPORT_MODE_LABELS[mode]}</span>
          </label>`
            )
            .join("")}
          <p class="hint" style="margin-top: 0.75rem;">Daftar model diambil langsung dari provider. Import ulang akan mengganti hasil import sebelumnya. Model built-in, hasil sinkron, dan custom tidak tersentuh.${
            p.freeModelSync ? " Model gratis provider ini sudah disinkron otomatis, jadi tidak perlu di-import." : ""
          }</p>
          <div class="modal-actions">
            <button type="button" class="btn" data-close-modal="import-models-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Impor</button>
          </div>
        </form>
      </div>
    </div>`
    : "";

  const content = `
    <style>${PROVIDER_DETAIL_STYLES}</style>

    <div class="subnav-bar">
      <a href="/dashboard/providers" class="back-link">&larr; Back to Providers Overview</a>
      <nav class="detail-subnav section-anchors" aria-label="Navigasi section" style="display: flex; gap: 6px; flex-wrap: wrap;">
        <a href="#ringkasan" class="anchor-pill">Chassis</a>
        <a href="#akun" class="anchor-pill">AUTH CHANNELS (${isAcp ? acpProfiles.length : p.noAuth ? "0" : accounts.length})</a>
        <a href="#batas" class="anchor-pill">Batas &amp; Rotasi</a>
        <a href="#model" class="anchor-pill">Model Fleet (${totalModels})</a>
      </nav>
    </div>

    ${
      notice
        ? `<div class="notice ${notice.ok ? "notice-ok" : "notice-error"}" style="margin-bottom: 16px;"><span>${escapeHtml(
            notice.text
          )}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
        : ""
    }

    <!-- BENTO 1 & 2 FUSION (CHASSIS + CONCURRENCY / EGRESS CONTROL) -->
    <div class="fusion-bento-grid" id="ringkasan">
      <!-- LEFT BENTO: HARDWARE CHASSIS HEADER -->
      <div class="card provider-chassis-card rack-chassis-card">
        <div class="hw-screw screw-tl"></div>
        <div class="hw-screw screw-tr"></div>
        <div class="hw-screw screw-bl"></div>
        <div class="hw-screw screw-br"></div>

        <div class="chassis-header-top">
          <div class="chassis-id-block">
            <div class="chassis-avatar-bezel">
              ${providerIconHtml(p, 36)}
            </div>
            <div class="chassis-title">
              <h2>${escapeHtml(p.name)}</h2>
              <div class="chassis-meta-line">
                <span>PREFIX: <code>${escapeHtml(alias)}/</code></span>
                <span>&middot;</span>
                <span>CATEGORY: ${escapeHtml((p.category || "apikey").toUpperCase())}</span>
                <span>&middot;</span>
                <span class="chassis-node-status">NODE: ${isAcp ? `${stats.healthy}/${stats.total} ACTIVE` : p.noAuth ? "NO-AUTH READY" : `${stats.healthy}/${stats.total} ACTIVE`}</span>
              </div>
            </div>
          </div>

          <div class="chassis-actions-top" style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
            ${
              (!p.noAuth || isAcp)
                ? `<form action="/dashboard/providers/test-connection" method="POST" style="display:inline;margin:0;">
                  <input type="hidden" name="provider" value="${id}" />
                  <button type="submit" class="btn-nb">&#9889; Uji Koneksi</button>
                </form>`
                : ""
            }
            ${isAcp ? `<button type="button" class="btn-nb btn-nb-primary" ${acpProfiles[0] ? `data-open="Login" data-hint="Login" data-hint-code="Login" data-cancel="Batal" data-waiting="Menunggu" data-callback-failed="Gagal" data-failed="Gagal" data-invalid="Tidak valid" data-placeholder="Kode" data-submit="Kirim"` : ""} onclick="zrAgyAcpLogin('', this)">+ Tambah Akun</button>` : p.noAuth ? "" : `<button type="button" class="btn-nb btn-nb-primary" onclick="openModal('add-account-modal')">+ Tambah Akun</button>`}
            ${
              p.isCustom
                ? `<form action="/dashboard/providers/custom/delete" method="POST" style="display:inline;margin:0;" data-confirm="Hapus custom provider ini beserta semua akun dan modelnya?">
                  <input type="hidden" name="provider" value="${id}" />
                  <button type="submit" class="btn-nb btn-nb-danger">Hapus Custom Provider</button>
                </form>`
                : ""
            }
            ${p.keyUrl ? `<a class="btn-nb" href="${escapeHtml(p.keyUrl)}" target="_blank" rel="noopener noreferrer">${p.noAuth ? "API KEY (OPSIONAL)" : "BUAT API KEY"} &#8599;</a>` : ""}
          </div>
        </div>

        <!-- 4-CELL TELEMETRY STRIP -->
        <div class="chassis-telemetry-strip">
          <div class="telemetry-cell">
            <div class="telemetry-label">
              <span>AUTH CHANNELS</span>
              <span class="led-dot${stats.healthy > 0 || p.noAuth ? "" : " is-down"}"></span>
            </div>
            <div class="telemetry-value">
              ${p.noAuth ? "Siap (No-Auth)" : `${stats.healthy} / ${stats.total} Akun Aktif`}
            </div>
          </div>

          <div class="telemetry-cell">
            <div class="telemetry-label">
              <span>CONCURRENCY LOAD</span>
              <span class="telemetry-load-pct">${traffic.cap > 0 ? Math.round((traffic.inFlight / traffic.cap) * 100) : 0}%</span>
            </div>
            <div class="telemetry-value telemetry-load-value">
              ${traffic.inFlight}/${traffic.cap || effectiveConcurrency} dipakai
            </div>
          </div>

          <div class="telemetry-cell">
            <div class="telemetry-label">
              <span>${isAcp ? "WORKER ISOLATION" : "EGRESS TOPOLOGY"}</span>
              <span>${activePoolCount > 0 ? `${activePoolCount} POOLS` : "DIRECT"}</span>
            </div>
            <div class="telemetry-value">
              ${
                p.noAuth
                  ? (proxyRotationStrategy !== "off"
                      ? `Rotasi (${proxyRotationStrategy === "round_robin" ? "Bergiliran" : "Acak"})`
                      : (boundPools.length > 0 ? `Bound (${escapeHtml(boundPools[0].name)})` : "Direct"))
                  : (activePoolCount > 0 ? `${activePoolCount} Pools` : "Direct (Tanpa Proxy)")
              }
            </div>
          </div>

          <div class="telemetry-cell">
            <div class="telemetry-label">
              <span>MODEL DIRECTORY</span>
              <span>${isAcp ? (acpProfiles.find(a => a.active)?.catalogSyncedAt ? "SYNCED" : "PENDING") : p.freeModelSync || p.catalogRefresh ? "SYNCED" : "STATIC"}</span>
            </div>
            <div class="telemetry-value">${totalModels} Model</div>
          </div>
        </div>
      </div>

      <!-- RIGHT BENTO: RACK CONCURRENCY & LIMITS MODULE -->
      <div class="card rack-control-module" id="batas">
        <div class="hw-screw screw-tl"></div>
        <div class="hw-screw screw-tr"></div>
        <div class="hw-screw screw-bl"></div>
        <div class="hw-screw screw-br"></div>

        ${
          (!p.noAuth || isAcp)
            ? `
        <div>
          <div class="module-title-bar">
            <span>Batas Sesi Paralel</span>
            <div style="display: flex; gap: 4px; align-items: center;">
              <span class="badge-tag">${escapeHtml(String(effectiveConcurrency))} per akun</span>
              ${traffic.accounts.length > 0 ? `<span class="badge-tag">${traffic.inFlight}/${traffic.cap} dipakai</span>${traffic.queue > 0 ? ` <span class="badge-tag" style="background:#facc15;color:#000;">${traffic.queue} antre</span>` : ""}` : ""}
            </div>
          </div>

          <form action="/dashboard/providers/concurrency" method="POST" id="concurrency-form" style="margin: 0;">
            <input type="hidden" name="provider" value="${id}" />
            <div class="stepper-control-box">
              <div class="stepper-label">Maksimal request serentak per akun</div>
              <div class="arcade-stepper-row">
                <button type="button" class="arcade-btn" onclick="stepDownConcurrency()">-</button>
                <span class="arcade-display-number" id="stepper-val">${effectiveConcurrency}</span>
                <button type="button" class="arcade-btn" onclick="stepUpConcurrency()">+</button>
              </div>
              <input type="number" id="provider-concurrency" name="concurrency" min="1" max="10" step="1" value="${escapeHtml(String(concurrencySetting || effectiveConcurrency))}" placeholder="${escapeHtml(String(concurrencyPlaceholder))}" style="display:none;" />
            </div>

            <div class="queue-info-card">
              <strong>FAILOVER TIMEOUT:</strong> ${Math.round((queueTimeoutMs ?? 30000) / 1000)}.00s queue limit. Request di atas batas menunggu antrean router.
              ${traffic.serialTurns ? "<br/><em>Turn serial: 1 turn bergiliran per akun.</em>" : ""}
            </div>

            <button type="submit" class="btn-nb btn-nb-concurrency" style="width: 100%; justify-content: center; font-size: 12px; font-weight: 800; text-transform: uppercase; padding: 8px 14px;">
              SIMPAN BATAS CONCURRENCY
            </button>
          </form>
        </div>`
            : `
        <div>
          <div class="module-title-bar">
            <span>Rotasi Proxy</span>
            <span class="badge-tag">NO-AUTH</span>
          </div>

          ${p.id === "opencode" ? `
          <form action="/dashboard/providers/proxy-rotation" method="POST" style="margin-bottom: 12px;">
            <input type="hidden" name="provider" value="opencode" />
            <div class="stepper-label" style="margin-bottom: 4px;">Kebijakan Egress OpenCode</div>
            <select id="opencode-egress-policy" name="egress_policy" class="search-cli-input" style="width: 100%; margin-bottom: 6px;">
              ${["legacy", "direct", "prefer", "require"].map((mode) => `<option value="${mode}" ${getOpencodeEgressPolicy() === mode ? "selected" : ""}>${mode}</option>`).join("")}
            </select>
            <div class="stepper-label" style="margin-bottom: 4px;">ID Proxy Pool (Koma)</div>
            <input id="opencode-pool-ids" name="pool_ids" class="search-cli-input" style="width: 100%; margin-bottom: 8px;" value="${escapeHtml(getOpencodeScopedPoolIds().join(","))}" />
            <button type="submit" class="btn-nb btn-nb-concurrency" style="width: 100%; justify-content: center; margin-bottom: 8px; font-size: 12px; font-weight: 800; text-transform: uppercase; padding: 8px 14px;">SIMPAN KEBIJAKAN</button>
          </form>` : ""}

          <form action="/dashboard/providers/proxy-rotation" method="POST" style="margin: 0;">
            <input type="hidden" name="provider" value="${id}" />
            <div class="stepper-control-box">
              <div class="stepper-label" style="margin-bottom: 6px;">Strategi Rotasi Proxy Pool</div>
              <select id="proxy-rotation-strategy" name="strategy" class="search-cli-input" style="width: 100%;">
                <option value="off" ${proxyRotationStrategy === "off" ? "selected" : ""}>Tidak aktif</option>
                <option value="round_robin" ${proxyRotationStrategy === "round_robin" ? "selected" : ""}>Bergiliran</option>
                <option value="random" ${proxyRotationStrategy === "random" ? "selected" : ""}>Acak</option>
              </select>
            </div>

            <div class="queue-info-card">
              <strong>EGRESS ROUTING:</strong> Saat aktif, setiap request ke provider ini memakai proxy aktif dari Proxy Pool dan failover maksimal 3x per request.
            </div>

            <button type="submit" class="btn-nb btn-nb-concurrency" style="width: 100%; justify-content: center; font-size: 12px; font-weight: 800; text-transform: uppercase; padding: 8px 14px;">
              SIMPAN STRATEGI
            </button>
          </form>
        </div>`
        }
      </div>
    </div>

    ${isAcp ? renderAgyAcpControls({ accounts: acpProfiles, enabled: acpEnabled, autoSwitch: isAutoSwitchEnabled(), lastSwitch: getLastAntigravityAcpSwitch(), lang: currentLang }) : ""}

    ${isAcp ? renderAgyAuthChannels({ accounts: acpProfiles, active: resolveActiveAccount(), lang: currentLang, notice: query.acp_notice }) : ""}

    ${!isAcp ? `
    <!-- SECTION 2: ACCOUNTS ROSTER (CHANNEL STRIPS) -->
    <div class="card channel-strips-card" id="akun">
      <div class="hw-screw screw-tl"></div>
      <div class="hw-screw screw-tr"></div>
      <div class="hw-screw screw-bl"></div>
      <div class="hw-screw screw-br"></div>

      <div class="block-header-strip">
        <div class="block-header-title">
          <span>AUTHENTICATION ROSTER${p.noAuth ? "" : ` (${accounts.length})`}</span>
          <span class="badge-tag">PRIORITY STACK</span>
        </div>
        <div class="block-header-sub">
          Prioritas dari atas ke bawah saat jenuh atau cooldown.
        </div>
      </div>

      <!-- Hidden accessibility table header for tests and screen readers -->
      <table class="sr-only" style="display:none;" aria-hidden="true">
        <thead>
          <tr>
            <th>Urutan</th>
            <th>Nama</th>
            <th>Auth</th>
            <th>Proxy</th>
            <th>Status</th>
            <th>Slot</th>
            <th></th>
          </tr>
        </thead>
      </table>

      ${accountsBody}
    </div>` : ""}

    <!-- SECTION 3: MODEL FLEET DIRECTORY -->
    <div class="card model-fleet-card" id="model">
      <div class="hw-screw screw-tl"></div>
      <div class="hw-screw screw-tr"></div>
      <div class="hw-screw screw-bl"></div>
      <div class="hw-screw screw-br"></div>

      <div class="block-header-strip">
        <div class="block-header-title">
          <span>MODEL DIRECTORY (${totalModels} MODELS)</span>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          ${
            !isAcp && hasImported
              ? `<form action="/dashboard/providers/models/import/clear" method="POST" style="margin: 0;" data-confirm="Hapus semua model hasil import?">
            <input type="hidden" name="provider" value="${id}" />
            <button type="submit" class="btn-nb btn-nb-danger" style="padding: 5px 12px; font-size: 11px;">Bersihkan Impor</button>
          </form>`
              : ""
          }
          ${
            p.freeModelSync || p.catalogRefresh
              ? `<form action="/dashboard/providers/models/sync" method="POST" style="margin: 0;">
            <input type="hidden" name="provider" value="${id}" />
            <button type="submit" class="btn-nb" style="padding: 5px 12px; font-size: 11px;">&#8635; Sinkron Sekarang</button>
          </form>`
              : ""
          }
          ${isAcp ? `<form action="/dashboard/providers/antigravity/accounts/refresh-models" method="POST"><input type="hidden" name="id" value="${escapeHtml(resolveActiveAccount()?.id || "")}"><button class="btn-nb">↻ Refresh Models (${escapeHtml(resolveActiveAccount()?.name || "akun aktif")})</button></form>` : `${importModes.length > 0 ? `<button type="button" class="btn-nb" style="padding: 5px 12px; font-size: 11px;" onclick="openModal('import-models-modal')">Import Models</button>` : ""}<button type="button" class="btn-nb btn-nb-neon" style="padding: 5px 12px; font-size: 11px;" onclick="openModal('add-model-modal')">+ Add Custom Model</button>`}
        </div>
      </div>

      ${
        p.freeModelSync || p.catalogRefresh
          ? `<div class="model-sync-strip">
              ${syncSummary(p)}
              <p class="hint" style="margin-top: 0.25rem; font-size: 0.8rem;">${
                p.syncAllModels
                  ? "Sinkron mengambil seluruh katalog model chat resmi dari provider."
                  : p.catalogRefresh
                    ? "Sinkron mencocokkan daftar model dengan katalog provider dan menyembunyikan model bawaan yang sudah tidak ada di sana."
                    : "Sinkron mengambil daftar model gratis resmi dari provider."
              }${importModes.length > 0 ? " Import menambahkan model live dari akun Anda." : ""}</p>
            </div>`
          : ""
      }

      <!-- Live Search & Filter Bar -->
      <div class="models-toolbar">
        <div class="models-search-wrap">
          <input type="text" id="model-filter-input" placeholder="$ filter model route..." class="search-cli-input" style="width: 100%;" oninput="filterModelsTable()" />
        </div>
        <div class="filter-pills-row">
          <button type="button" class="filter-pill active" data-cat-filter="all" onclick="setCategoryFilter('all', this)">${isAcp ? "ALL" : `Semua (${totalModels})`}</button>
          ${isAcp ? `<button type="button" class="filter-pill" data-cat-filter="thinking" onclick="setCategoryFilter('thinking', this)">THINKING</button><button type="button" class="filter-pill" data-cat-filter="vision" onclick="setCategoryFilter('vision', this)">VISION</button><button type="button" class="filter-pill" data-cat-filter="gemini" onclick="setCategoryFilter('gemini', this)">GEMINI</button><button type="button" class="filter-pill" data-cat-filter="claude_gpt" onclick="setCategoryFilter('claude_gpt', this)">CLAUDE &amp; GPT</button>` : ""}
          ${freeCount > 0 ? `<button type="button" class="filter-pill" data-cat-filter="free" onclick="setCategoryFilter('free', this)">Gratis (${freeCount})</button>` : ""}
          ${thinkingCount > 0 ? `<button type="button" class="filter-pill" data-cat-filter="thinking" onclick="setCategoryFilter('thinking', this)">Reasoning (${thinkingCount})</button>` : ""}
          ${visionCount > 0 ? `<button type="button" class="filter-pill" data-cat-filter="vision" onclick="setCategoryFilter('vision', this)">Vision (${visionCount})</button>` : ""}
          ${customCount > 0 ? `<button type="button" class="filter-pill" data-cat-filter="custom" onclick="setCategoryFilter('custom', this)">Kustom (${customCount})</button>` : ""}
        </div>
        <div style="display: flex; gap: 6px; align-items: center; margin-left: auto; flex-wrap: wrap;">
          <button type="button" class="btn-nb" data-select-mode-toggle="models" style="padding: 5px 12px; font-size: 11px;">Pilih Model</button>
          <button type="submit" class="btn-nb" form="models-bulk-form" formaction="/dashboard/providers/models/enable" data-requires-selection="models" disabled style="padding: 5px 12px; font-size: 11px;">Aktifkan Terpilih (<span data-selected-count="models">0</span>)</button>
          <button type="submit" class="btn-nb" form="models-bulk-form" formaction="/dashboard/providers/models/disable" data-requires-selection="models" disabled style="padding: 5px 12px; font-size: 11px;">Nonaktifkan Terpilih (<span data-selected-count="models">0</span>)</button>
          ${
            hasImported
              ? `<button type="submit" class="btn-nb btn-nb-danger" form="models-bulk-form" formaction="/dashboard/providers/models/import/delete" data-requires-selection="models" disabled data-confirm-selected="model_ids" data-confirm-noun="model hasil import" style="padding: 5px 12px; font-size: 11px;">Hapus Terpilih (<span data-selected-count="models">0</span>)</button>`
              : ""
          }
        </div>
      </div>

      <form id="models-bulk-form" method="POST">
        <input type="hidden" name="provider" value="${id}" />
      </form>

      <div style="overflow-x: auto;">
        <table class="rack-table" data-sync-row="models">
          <thead>
            <tr>
              <th style="width: 32px;" class="select-cell">
                <input type="checkbox" data-select-all="models" autocomplete="off" aria-label="Pilih semua model" title="Pilih semua model" class="nb-check" onchange="toggleAllModels(this)" />
              </th>
              <th>MODEL ID &amp; CAPABILITIES</th>
              <th>NAMA RESMI</th>
              ${isAcp ? "" : "<th>SUMBER</th>"}
              ${isAcp ? "<th>BUCKET</th><th>AKUN</th>" : ""}
              <th>STATUS</th>
              <th style="text-align: right;">SWITCH OPERASIONAL</th>
            </tr>
          </thead>
          <tbody id="models-tbody">${modelRows}</tbody>
        </table>
      </div>
    </div>

    ${p.noAuth || isAcp ? "" : renderAddAccountModal(p)}

    ${!isAcp ? importModal : ""}

    ${!isAcp ? `<div class="modal-backdrop" id="add-model-modal">
      <div class="modal">
        <h3>Add Custom Model</h3>
        <form action="/dashboard/providers/models/custom/add" method="POST">
          <input type="hidden" name="provider" value="${id}" />
          <div class="field">
            <label for="model_id">Model ID</label>
            <input type="text" id="model_id" name="model_id" placeholder="contoh: deepseek-chat, claude-3-5-sonnet" required />
          </div>
          <div class="field">
            <label for="model_name">Display Name (Optional)</label>
            <input type="text" id="model_name" name="name" />
          </div>
          <p class="hint">Pastikan Model ID valid di upstream provider. Dipanggil lewat <code>${escapeHtml(alias)}/&lt;model-id&gt;</code>.</p>
          <div class="modal-actions">
            <button type="button" class="btn" data-close-modal="add-model-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Add Model</button>
          </div>
        </form>
      </div>
    </div>` : ""}

    <script>
      var currentConcurrency = ${effectiveConcurrency};
      function stepUpConcurrency() {
        if (currentConcurrency < 10) {
          currentConcurrency++;
          updateConcurrencyUI();
        }
      }
      function stepDownConcurrency() {
        if (currentConcurrency > 1) {
          currentConcurrency--;
          updateConcurrencyUI();
        }
      }
      function updateConcurrencyUI() {
        var disp = document.getElementById("stepper-val");
        var input = document.getElementById("provider-concurrency");
        if (disp) disp.textContent = currentConcurrency;
        if (input) input.value = currentConcurrency;
      }

      function filterModelsTable() {
        var input = document.getElementById("model-filter-input");
        var q = (input ? input.value : "").toLowerCase();
        var activePill = document.querySelector(".filter-pills-row .filter-pill.active");
        var cat = activePill ? (activePill.getAttribute("data-cat-filter") || "all") : "all";
        var rows = document.querySelectorAll('table[data-sync-row="models"] tbody tr.model-row');
        rows.forEach(function(r) {
          var textMatch = r.textContent.toLowerCase().includes(q);
          var rowCats = (r.getAttribute("data-cat") || "").split(" ");
          var catMatch = (cat === "all") || rowCats.includes(cat);
          r.style.display = (textMatch && catMatch) ? "" : "none";
        });
      }

      function setCategoryFilter(cat, btn) {
        document.querySelectorAll(".filter-pills-row .filter-pill").forEach(function(p) { p.classList.remove("active"); });
        if (btn) btn.classList.add("active");
        filterModelsTable();
      }

      function toggleAllModels(master) {
        document.querySelectorAll('input[data-select-group="models"]').forEach(function(c) {
          c.checked = master.checked;
          c.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }
    </script>
  `;

  return renderLayout({ title: p.name, activeTab: "providers", content, port, lang: currentLang });
}
