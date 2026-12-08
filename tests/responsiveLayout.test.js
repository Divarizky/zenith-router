import test from "node:test";
import assert from "node:assert/strict";
import { initDb } from "../src/db/index.js";
import { app } from "../src/index.js";
import { renderLayout } from "../src/ui/layout.js";

test("responsive layout: shell has drawer toggle, backdrop, and responsive tokens", async () => {
  initDb(":memory:");
  const res = await app.request("/dashboard");
  const html = await res.text();
  const providerHtml = await (await app.request("/dashboard/providers/antigravity")).text();
  const proxyHtml = await (await app.request("/dashboard/proxies")).text();
  const usageHtml = await (await app.request("/dashboard/usage")).text();

  // 1. Tombol toggle drawer harus ada dengan kontrol ARIA
  assert.match(html, /class="sidebar-toggle"[^>]*aria-controls="sidebar"/);
  assert.match(html, /id="sidebar-backdrop"/);

  // 2. Token responsif baru
  assert.match(html, /--sidebar-w:\s*256px;/);
  assert.match(html, /--page-pad:\s*clamp\(/);
  assert.match(html, /--content-max:\s*1720px;/);

  // 3. Aturan responsif media queries
  assert.match(html, /@media \(max-width: 900px\)\s*\{[\s\S]*?\.sidebar-toggle\s*\{\s*display:\s*flex;\s*\}/);
  assert.match(html, /@media \(max-width: 900px\)\s*\{[\s\S]*?\.sidebar\s*\{[\s\S]*?transform:\s*translateX\(-100%\);/);
  assert.match(html, /body\.nav-open \.sidebar\s*\{\s*transform:\s*translateX\(0\);/);
  assert.match(html, /@media \(max-width: 640px\)/);
  assert.match(html, /@media \(max-width: 480px\)/);
  assert.match(html, /@media \(max-width: 380px\)/);
  assert.match(html, /\.sidebar\s*\{[\s\S]*?z-index:\s*90;/);
  assert.match(html, /\.sidebar-backdrop\s*\{[\s\S]*?z-index:\s*80;/);
  assert.match(html, /\.main-header\s*\{[\s\S]*?z-index:\s*40;/);
  assert.match(html, /\.modal-backdrop\s*\{[\s\S]*?z-index:\s*1000;/);
  assert.doesNotMatch(html, /@media \(max-width: 380px\)[\s\S]*?\.nav-link span\s*\{\s*display:\s*none;/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /env\(safe-area-inset-/);
  assert.match(html, /@media \(max-width: 900px\)[\s\S]*?\.main-header\s*\{[\s\S]*?top:\s*0;[\s\S]*?padding-top:\s*calc\(0\.6rem \+ env\(safe-area-inset-top\)\);/);
  assert.match(html, /\.grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*200px\),\s*1fr\)\)/);
  assert.match(html, /\.grid-3\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(100%,\s*280px\),\s*1fr\)\)/);
  assert.match(html, /\.textarea-mono\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(providerHtml, /#acp-workers \.acp-worker-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\) auto auto/);
  assert.match(providerHtml, /@media \(max-width: 640px\)[\s\S]*?#acp-workers \.acp-worker-row\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(proxyHtml, /\.proxy-hero-meta\s*\{[^}]*flex:\s*1 1 min\(100%,\s*320px\)/);
  assert.match(usageHtml, /@media \(max-width: 420px\)[\s\S]*?\.telemetry-grid\s*\{\s*grid-template-columns:\s*1fr;/);
  assert.match(html, /@media \(max-width: 900px\)[\s\S]*?input[^}]*font-size:\s*16px/);
  assert.match(html, /@media \(max-width: 480px\)[\s\S]*?\.zr-toast\s*\{[^}]*max-width:\s*none;/);
});

test("responsive layout: tables and topology maintain horizontal scroll on mobile", async () => {
  initDb(":memory:");
  const usageRes = await app.request("/dashboard/usage");
  const usageHtml = await usageRes.text();

  // Topology wrapper scroll di ponsel
  assert.match(usageHtml, /\.topology-wrap\s*\{\s*overflow-x:\s*auto;\s*-webkit-overflow-scrolling:\s*touch;\s*\}/);
  assert.match(usageHtml, /\.topology-canvas\s*\{\s*min-width:\s*620px;\s*\}/);

  // Tabel memiliki pembungkus overflow-x
  assert.match(usageHtml, /\.card:has\(table\)\s*\{\s*overflow-x:\s*auto;\s*-webkit-overflow-scrolling:\s*touch;\s*\}/);
});

test("responsive layout: combos pane adapts from clamp to 100% on narrow width", async () => {
  initDb(":memory:");
  const combosRes = await app.request("/dashboard/providers?tab=combos");
  const combosHtml = await combosRes.text();

  assert.match(combosHtml, /\.combos-master-pane\s*\{[\s\S]*?clamp\(240px,\s*26vw,\s*340px\)/);
  assert.match(combosHtml, /@media \(max-width: 1080px\)\s*\{[\s\S]*?\.combos-master-pane\s*\{[\s\S]*?width:\s*100%;/);
  assert.match(combosHtml, /\.combo-master-list\s*\{\s*max-height:\s*none;\s*overflow-y:\s*visible;\s*padding-right:\s*0;/);
  assert.match(combosHtml, /#model-picker-modal\s*\{\s*z-index:\s*1050;/);
});

test("responsive layout: script closes drawer on ESC and backdrop click", () => {
  const html = renderLayout({ title: "Test", content: "<div>hello</div>" });
  assert.match(html, /document\.body\.classList\.remove\('nav-open'\)/);
  assert.match(html, /sidebarBackdrop\.addEventListener\('click',\s*closeNav\)/);
  assert.match(html, /navLink.*matchMedia.*max-width: 900px/);
});

test("responsive layout: sidebar logout button text is protected against clipping", () => {
  const htmlId = renderLayout({ title: "Test ID", content: "", lang: "id" });
  assert.match(htmlId, /class="btn btn-danger btn-sm sidebar-logout-btn"/);
  assert.match(htmlId, />Keluar<\/button>/);
  assert.match(htmlId, /\.sidebar-actions \.sidebar-logout-btn\s*\{[\s\S]*?white-space:\s*nowrap;/);
  assert.match(htmlId, /\.sidebar-actions \.sidebar-lang-form\s*\{[\s\S]*?flex:\s*0 0 auto;/);

  const htmlEn = renderLayout({ title: "Test EN", content: "", lang: "en" });
  assert.match(htmlEn, />Log out<\/button>/);
});

test("responsive layout: rendered CSS has balanced curly braces", () => {
  const html = renderLayout({ title: "CSS Check", content: "<div>ok</div>" });
  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch, "rendered layout should contain a <style> block");
  const css = styleMatch[1];
  let depth = 0;
  for (const ch of css) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    assert.ok(depth >= 0, "CSS should not have unmatched closing brace");
  }
  assert.equal(depth, 0, "CSS should have balanced opening and closing braces");
});
