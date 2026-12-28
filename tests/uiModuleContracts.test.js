import test from "node:test";
import assert from "node:assert/strict";

import * as layoutFacade from "../src/ui/layout.js";
import * as layoutIcons from "../src/ui/layout/icons.js";
import { LAYOUT_CSS } from "../src/ui/layout/styles.js";
import { LAYOUT_FOUNDATION_CSS } from "../src/ui/layout/foundations.js";
import { LAYOUT_COMPONENT_CSS } from "../src/ui/layout/controls.js";
import { LAYOUT_FORM_CSS } from "../src/ui/layout/forms.js";
import { LAYOUT_PANEL_CSS } from "../src/ui/layout/panels.js";
import * as usageFacade from "../src/ui/pages/usage.js";
import * as usageRendering from "../src/ui/pages/usage/rendering.js";
import { TOPOLOGY_STYLES } from "../src/ui/pages/usage/topologyStyles.js";
import { TOPOLOGY_SCRIPT } from "../src/ui/pages/usage/topologyScript.js";
import * as proxiesFacade from "../src/ui/pages/proxies.js";
import * as proxyRendering from "../src/ui/pages/proxies/rendering.js";
import * as proxyHandlers from "../src/ui/pages/proxies/handlers.js";
import { PROXIES_CSS } from "../src/ui/pages/proxies/styles.js";
import { PROXY_HERO_CSS } from "../src/ui/pages/proxies/heroStyles.js";
import { PROXY_CARD_CSS } from "../src/ui/pages/proxies/cardStyles.js";
import { PROXY_ROTATION_CSS } from "../src/ui/pages/proxies/rotationStyles.js";
import { PROXY_RESPONSIVE_CSS } from "../src/ui/pages/proxies/responsiveStyles.js";

test("UI facades retain their public exports", () => {
  assert.deepEqual(Object.keys(layoutFacade).sort(), ["capabilityIcons", "icon", "renderLayout"].sort());
  assert.equal(layoutFacade.renderLayout instanceof Function, true);
  assert.equal(layoutFacade.icon, layoutIcons.icon);
  assert.equal(layoutFacade.capabilityIcons, layoutIcons.capabilityIcons);

  assert.deepEqual(Object.keys(usageFacade), ["renderUsagePage"]);
  assert.equal(usageFacade.renderUsagePage, usageRendering.renderUsagePage);

  assert.deepEqual(Object.keys(proxiesFacade).sort(), [
    "handleAddProxy", "handleBulkDeleteProxies", "handleBulkDisableProxies",
    "handleBulkEnableProxies", "handleDeleteProxy", "handleImportProxies",
    "handleProbeProxyIp", "handleRefreshAllProxies", "handleTestProxy", "handleToggleProxy",
    "handleUpdateProxy", "renderProxiesPage", "renderProxyContent",
  ].sort());
  assert.equal(proxiesFacade.renderProxyContent, proxyRendering.renderProxyContent);
  assert.equal(proxiesFacade.renderProxiesPage, proxyRendering.renderProxiesPage);
  for (const name of Object.keys(proxyHandlers)) assert.equal(proxiesFacade[name], proxyHandlers[name]);
});

test("split stylesheet modules preserve aggregate CSS byte-for-byte", () => {
  assert.ok(LAYOUT_CSS.includes(LAYOUT_FOUNDATION_CSS));
  assert.ok(LAYOUT_CSS.includes(LAYOUT_COMPONENT_CSS));
  assert.ok(LAYOUT_CSS.includes(LAYOUT_FORM_CSS));
  assert.ok(LAYOUT_CSS.includes(LAYOUT_PANEL_CSS));
  assert.equal(PROXIES_CSS, `${PROXY_HERO_CSS}${PROXY_CARD_CSS}${PROXY_ROTATION_CSS}${PROXY_RESPONSIVE_CSS}`);
  assert.match(TOPOLOGY_STYLES, /^    <style>/);
  assert.match(TOPOLOGY_STYLES, /<\/style>$/);
  assert.match(TOPOLOGY_SCRIPT, /^    <script>/);
  assert.match(TOPOLOGY_SCRIPT, /<\/script>$/);
});

test("layout facade still renders shell and topology assets into HTML", () => {
  const html = layoutFacade.renderLayout({ title: "Contract", content: "<section>content</section>" });
  assert.match(html, /<title>Contract &middot; Zenith Router<\/title>/);
  assert.match(html, /<section>content<\/section>/);
  assert.match(html, /class="app-shell"/);
  assert.ok(TOPOLOGY_STYLES.length > 0);
  assert.ok(TOPOLOGY_SCRIPT.length > 0);
});
