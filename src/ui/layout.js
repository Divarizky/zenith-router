import { escapeHtml } from "./html.js";
import { isUsingDefaultPassword } from "../services/dashboardAuth.js";
import { t, DEFAULT_LANGUAGE } from "./i18n/index.js";
// Versi sidebar dibaca dari package.json, sama dengan banner CLI dan User-Agent upstream.
import pkg from "../../package.json" with { type: "json" };
import { NAV_ITEMS, icon, capabilityIcons } from "./layout/icons.js";
import { LAYOUT_CSS } from "./layout/styles.js";
import { LAYOUT_HEAD_THEME_SCRIPT, LAYOUT_CLIENT_SCRIPT } from "./layout/clientScript.js";

export { icon, capabilityIcons };

export function renderLayout({ title = "Zenith Router", activeTab = "overview", content = "", port = 20120, extraScripts = "", lang = DEFAULT_LANGUAGE }) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const navHtml = NAV_ITEMS.map(
    (item) => `
      <a href="${item.href}" class="nav-link ${item.id === activeTab ? "active" : ""}"${item.id === activeTab ? ' aria-current="page"' : ""}>
        ${icon(item.icon)}
        <span>${t(item.key, {}, currentLang)}</span>
      </a>`
  ).join("");

  return `<!DOCTYPE html>
<html lang="${escapeHtml(currentLang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <link rel="icon" type="image/png" href="/logo.png">
  <title>${escapeHtml(title)} &middot; Zenith Router</title>
  <style>
    ${LAYOUT_CSS}
    </style>
    <script data-once>
    ${LAYOUT_HEAD_THEME_SCRIPT}
    </script>
</head>
<body>
  <div class="app-shell">
    <button type="button" class="sidebar-backdrop" id="sidebar-backdrop" aria-hidden="true" tabindex="-1"></button>
    <aside class="sidebar" id="sidebar" role="navigation" aria-label="Navigasi utama">
      <div class="sidebar-header">
        <div class="brand">
          <img src="/logo.png" alt="Zenith Router" class="brand-logo" width="36" height="36" />
          <div class="brand-text">
            <h1>ZENITH ROUTER</h1>
            <small>v${pkg.version}</small>
          </div>
        </div>
      </div>
      <div id="update-badge"></div>
      <nav aria-label="Navigasi utama" class="sidebar-nav">${navHtml}</nav>
      <div class="sidebar-footer">
        <div class="sidebar-status">
          <span class="pill pill-success"><span class="dot dot-success" style="width:7px;height:7px;display:inline-block;"></span> ${escapeHtml(t("common.online", {}, currentLang))} &middot; ${escapeHtml(t("common.port", {}, currentLang))} ${escapeHtml(port)}</span>
        </div>
        <div class="sidebar-actions">
          <form action="/dashboard/language" method="POST" class="sidebar-lang-form">
            <input type="hidden" name="lang" value="${currentLang === "id" ? "en" : "id"}">
            <button type="submit" class="btn btn-secondary btn-sm sidebar-lang-btn" title="${currentLang === "id" ? "Switch to English" : "Ganti ke Bahasa Indonesia"}">
              ${currentLang === "id" ? "EN" : "ID"}
            </button>
          </form>
          <button type="button" class="btn btn-secondary btn-icon" id="theme-toggle" aria-label="${escapeHtml(t("common.toggle_theme", {}, currentLang))}" title="${escapeHtml(t("common.toggle_theme", {}, currentLang))}">
            <span class="theme-icon theme-icon-moon">${icon("moon")}</span>
            <span class="theme-icon theme-icon-sun">${icon("sun")}</span>
          </button>
          <form action="/dashboard/logout" method="POST" class="sidebar-logout-form">
            <button type="submit" class="btn btn-danger btn-sm sidebar-logout-btn" title="${escapeHtml(t("common.logout", {}, currentLang))}">${escapeHtml(t("common.logout", {}, currentLang))}</button>
          </form>
        </div>
      </div>
    </aside>
    <div class="main-content">
      <main class="main">
        <header class="main-header">
          <div class="topbar">
            <button type="button" class="sidebar-toggle" aria-label="Toggle navigasi" aria-expanded="false" aria-controls="sidebar">
              <span class="icon-menu">${icon("menu", 20)}</span>
              <span class="icon-close">${icon("close", 20)}</span>
            </button>
            <div class="main-header-title">
              <div class="crumb"><a href="/dashboard">Zenith Router</a> / <strong>${escapeHtml(title)}</strong></div>
              <span class="duct-tape">LOCAL ROUTER // ONLINE</span>
              <h2 class="editorial-title">${escapeHtml(title)}</h2>
            </div>
            <div class="main-header-status">
              <span class="pill pill-success"><span class="dot dot-success" style="width:7px;height:7px;display:inline-block;"></span> ${escapeHtml(t("common.online", {}, currentLang))} &middot; ${escapeHtml(t("common.port", {}, currentLang))} ${escapeHtml(port)}</span>
            </div>
          </div>
        </header>
        ${isUsingDefaultPassword() ? `
        <div class="banner banner-warning">
          <span><strong>${currentLang === "en" ? "Warning:" : "Perhatian:"}</strong> ${escapeHtml(t("common.default_password_warning", {}, currentLang))}</span>
          <a href="/dashboard/settings#password" class="btn btn-ghost">${escapeHtml(t("common.change_password_btn", {}, currentLang))}</a>
        </div>` : ""}
        ${content}
      </main>
    </div>
  </div>
  <div class="zr-confirm-backdrop" id="zr-confirm">
    <div class="zr-confirm" role="dialog" aria-modal="true" aria-labelledby="zr-confirm-title" aria-describedby="zr-confirm-msg">
      <h3 id="zr-confirm-title">${escapeHtml(t("common.confirm_title", {}, currentLang))}</h3>
      <p id="zr-confirm-msg"></p>
      <div class="modal-actions">
        <button type="button" class="btn" id="zr-confirm-cancel">${escapeHtml(t("common.confirm_cancel", {}, currentLang))}</button>
        <button type="button" class="btn btn-danger" id="zr-confirm-ok">${escapeHtml(t("common.confirm_proceed", {}, currentLang))}</button>
      </div>
    </div>
  </div>
  <script src="/zr-live.js" data-once></script>
  <script data-once>
    ${LAYOUT_CLIENT_SCRIPT}
  </script>
  ${extraScripts}
</body>
</html>`;
}
