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

export function renderProvidersPage(port = 20120, query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const activeTab = query.tab === "combos" ? "combos" : "providers";
  const connections = getConnections();
  const byProvider = new Map();
  for (const c of connections) {
    if (!byProvider.has(c.provider)) byProvider.set(c.provider, []);
    byProvider.get(c.provider).push(c);
  }

  const allImported = listImportedModels();
  const allCustom = listCustomModels();

  const sections = SECTIONS.map((s) => {
    const getRank = (p) => {
      if (p.noAuth) return 0;
      const healthy = p.accountSource === "acp"
        ? listAntigravityAcpProfiles().filter(a => a.status === "ready" || a.status === "limited").length
        : accountStats(byProvider.get(p.id) || []).healthy;
      return healthy > 0 ? 1 : 2;
    };
    const providers = getAllProviders()
      .filter((p) => (p.category || "apikey") === s.category)
      // Ready (noAuth) first, then connected, then alphabetical.
      .sort((a, b) => {
        const ra = getRank(a);
        const rb = getRank(b);
        return ra - rb || a.name.localeCompare(b.name);
      });
    if (providers.length === 0) return "";

    const cards = providers
      .map((p, index) => {
        const acpProfiles = p.accountSource === "acp" ? listAntigravityAcpProfiles() : null;
        const stats = acpProfiles
          ? { total: acpProfiles.length, healthy: acpProfiles.filter(a => a.status === "ready" || a.status === "limited").length }
          : accountStats(byProvider.get(p.id) || []);
        const isConnected = Boolean(p.noAuth || stats.healthy > 0);
        const modelCount = countProviderModels(
          p,
          allImported.filter((m) => m.provider === p.id),
          allCustom.filter((m) => m.provider === p.id)
        );
        const prefix = primaryAlias(p);
        const slotNum = String(index + 1).padStart(2, "0");
        const statusText = isConnected ? "ONLINE" : "STANDBY";
        const actionText = isConnected ? "OPEN MODULE &rarr;" : "CONFIGURE &rarr;";

        return `
      <a class="card provider-card ${isConnected ? "is-active" : ""}" href="${providerUrl(p.id)}">
        <div class="provider-card-strip">
          <div class="provider-strip-left">
            <span class="provider-status-led ${isConnected ? "is-online" : "is-standby"}" aria-hidden="true"></span>
            <span class="provider-strip-meta"><code>${escapeHtml(statusText)} &middot; ${escapeHtml(prefix)}/</code></span>
          </div>
          <div class="provider-strip-right">
            <span class="provider-model-count">${modelCount} MODEL</span>
          </div>
        </div>
        <div class="provider-card-body">
          <div class="provider-icon-box">
            ${providerIconHtml(p, 36)}
          </div>
          <div class="provider-body-content">
            <h3 class="provider-name">${escapeHtml(p.name)}</h3>
            <div class="provider-body-pills">
              ${statusPill(p, stats, byProvider.get(p.id) || [])}
              ${freeTierPills(p.id)}
            </div>
          </div>
        </div>
        <div class="provider-card-foot">
          <span class="provider-slot-tag">[SLOT #${slotNum}]</span>
          <span class="provider-action-label ${isConnected ? "is-ready" : "is-pending"}">${actionText}</span>
        </div>
        <span class="sr-only" style="display:none"><code>${escapeHtml(prefix)}/</code> &middot; ${modelCount} model</span>
      </a>`;
      })
      .join("");

    return `
    <section class="section">
      <div class="section-head">
        <h3>${s.title}</h3>
        <p class="hint">${s.hint}</p>
      </div>
      <div class="grid-3">${cards}</div>
    </section>`;
  }).join("");

  const tabBar = `
    <div class="page-tabs" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem;">
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <a class="page-tab ${activeTab === "providers" ? "active" : ""}" href="/dashboard/providers">Providers</a>
        <a class="page-tab ${activeTab === "combos" ? "active" : ""}" href="/dashboard/providers?tab=combos">Combos</a>
      </div>
      <div>
        <button type="button" class="btn btn-primary btn-sm" onclick="openModal('add-custom-provider-modal')">+ Custom Provider</button>
      </div>
    </div>`;

  const addCustomProviderModal = `
    <div class="modal-backdrop" id="add-custom-provider-modal">
      <div class="modal">
        <h3>Tambah Custom Provider</h3>
        <form action="/dashboard/providers/custom/add" method="POST">
          <div class="field">
            <label for="cp-name">${currentLang === "en" ? "Provider Name" : "Nama Provider"}</label>
            <input type="text" id="cp-name" name="name" placeholder="${escapeHtml(t("providers.form_name_placeholder", {}, currentLang))}" required />
          </div>
          <div class="field">
            <label for="cp-prefix">${currentLang === "en" ? "Model Prefix (Wire Syntax)" : "Prefix Model (Wire Syntax)"}</label>
            <input type="text" id="cp-prefix" name="prefix" placeholder="${escapeHtml(t("providers.form_prefix_placeholder", {}, currentLang))}" required pattern="[a-zA-Z0-9_-]+" />
            <p class="hint">${currentLang === "en" ? "Prefix to invoke models, e.g. " : "Prefix untuk memanggil model, misal "}<code>lms/&lt;model&gt;</code>.</p>
          </div>
          <div class="field">
            <label for="cp-base-url">Base URL</label>
            <input type="url" id="cp-base-url" name="base_url" placeholder="${escapeHtml(t("providers.form_base_url_placeholder", {}, currentLang))}" required />
            <p class="hint">${currentLang === "en" ? "Root API endpoint URL (e.g. " : "URL endpoint API root (misal "}<code>http://127.0.0.1:1234/v1</code>${currentLang === "en" ? " or " : " atau "}<code>https://api.mistral.ai/v1</code>).</p>
          </div>
          <div class="field">
            <label for="cp-api-type">${currentLang === "en" ? "API Protocol Type" : "Tipe Protokol API"}</label>
            <select id="cp-api-type" name="api_type">
              <option value="openai">OpenAI Compatible (/chat/completions)</option>
              <option value="claude">Anthropic Compatible (/messages)</option>
            </select>
          </div>
          <div class="field">
            <label for="cp-headers">${currentLang === "en" ? "Custom Headers (Optional, JSON format)" : "Custom Headers (Opsional, Format JSON)"}</label>
            <input type="text" id="cp-headers" name="custom_headers" placeholder='{"X-Custom-Header": "value"}' />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn" data-close-modal="add-custom-provider-modal">${escapeHtml(t("common.cancel", {}, currentLang))}</button>
            <button type="submit" class="btn btn-primary">${currentLang === "en" ? "Save Provider" : "Simpan Provider"}</button>
          </div>
        </form>
      </div>
    </div>`;

  const content =
    activeTab === "combos"
      ? tabBar + renderCombosContent(query, currentLang)
      : tabBar + sections + addCustomProviderModal;

  return renderLayout({
    title:
      activeTab === "combos"
        ? (currentLang === "en" ? "Model Combos" : "Combos")
        : activeTab === "proxy"
          ? (currentLang === "en" ? "Proxy Pools — Zenith Router" : "Proxy — Zenith Router")
          : (currentLang === "en" ? "Providers & Accounts" : "Providers"),
    activeTab: "providers",
    content,
    port,
    lang: currentLang,
  });
}

/**
 * Account row priority cell: the #n badge plus up/down controls, matching
 * the neobrutalist hardware stepper style. A lone account has nothing to reorder against.
 */
