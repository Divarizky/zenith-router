import { getLastProvider } from "../../../services/usage.js";
import { getActiveProviders } from "../../../services/trafficGuard.js";
import { getConnections } from "../../../db/index.js";
import { getAllProviders, getProvider } from "../../../providers/index.js";
import { listAntigravityAcpProfiles } from "../../../services/antigravityAcp/profiles.js";
import { escapeHtml } from "../../html.js";
import { getProviderIconPath } from "../../assets.js";
import { TOPOLOGY_STYLES } from "./topologyStyles.js";
import { TOPOLOGY_SCRIPT } from "./topologyScript.js";

/**
 * Build router-centered topology data: linked providers + per-provider usage.
 */
export function buildTopologyData(stats) {
  const usageByProvider = new Map(
    (stats.by_provider || []).map((p) => [String(p.provider).toLowerCase(), p])
  );
  const activeByProvider = new Map();
  try {
    for (const conn of getConnections()) {
      if (conn.is_active !== 1) continue;
      const key = String(conn.provider).toLowerCase();
      activeByProvider.set(key, (activeByProvider.get(key) || 0) + 1);
    }
  } catch {}
  try {
    const acpProfiles = listAntigravityAcpProfiles().filter((a) => a.enabled);
    if (acpProfiles.length > 0) {
      activeByProvider.set("antigravity", (activeByProvider.get("antigravity") || 0) + acpProfiles.length);
    }
  } catch {}

  const nodes = [];
  for (const p of getAllProviders()) {
    const def = getProvider(p.id) || p;
    const key = String(def.id).toLowerCase();
    const linked = activeByProvider.has(key) || def.noAuth === true;
    if (!linked) continue;
    const usage = usageByProvider.get(key) || { count: 0, total_tokens: 0 };
    nodes.push({
      id: def.id,
      name: def.name || def.id,
      icon: getProviderIconPath(def.id),
      accounts: activeByProvider.get(key) || 0,
      noAuth: def.noAuth === true,
      requests: usage.count || 0,
      tokens: usage.total_tokens || 0,
    });
  }
  nodes.sort((a, b) => b.tokens - a.tokens);
  const summary = stats.summary || {};
  const inputTokens = Number(summary.total_input_tokens) || 0;
  const cacheReadTokens = Number(summary.total_cache_read_tokens) || 0;
  return {
    nodes,
    linkedCount: nodes.length,
    totalCount: getAllProviders().length,
    cachePercent: inputTokens > 0 ? (cacheReadTokens / inputTokens) * 100 : null,
    active: [...getActiveProviders()],
    last: getLastProvider(),
  };
}

/**
 * 360° Radial Router Topology (Deconstructivist Editorial / Swiss Punk Neo-brutalism):
 * Central Zenith Transit Gateway hub at the center with upstream providers arranged in a 360°
 * radial ellipse, linked with curved telemetry patch cables, live signal flow animations,
 * tactile industrial cargo tags [REF.xx], and analog VU meters.
 */
export function renderTopologyPane(topology) {
  const dataJson = escapeHtml(JSON.stringify(topology));
  const linkedLabel = `${topology.linkedCount ?? 0}/${topology.totalCount ?? 0} LINKED`;
  const cacheLabel = topology.cachePercent == null
    ? "Belum ada data"
    : `${topology.cachePercent.toFixed(1)}% HIT`;
  return `
    <div class="topology-wrap" data-topology='${dataJson}' data-logo="/logo.png">
      <div class="canvas-stage topology-canvas" id="canvas-stage">
        <!-- Editorial Background Grid Lines & Corner Crop Marks -->
        <div class="editorial-grid-lines"></div>
        <div class="crop-mark crop-tl">+ 00:00</div>
        <div class="crop-mark crop-tr">+ 10:00</div>
        <div class="crop-mark crop-bl">+ 00:99</div>
        <div class="crop-mark crop-br">+ 10:99</div>

        <!-- SVG Layer for Wires and Traveling Packets -->
        <svg class="svg-layer" id="svg-layer">
          <defs>
            <filter id="topo-glow-0"><feGaussianBlur in="SourceGraphic" stdDeviation="3"/></filter>
          </defs>
        </svg>

        <!-- Central Hub: Zenith Gateway Core -->
        <div class="hub-container topo-router" id="hub-container">
          <div class="hub-box topo-router-core">
            <div class="hub-duct-tape">&ldquo;GATEWAY CORE // 20120&rdquo;</div>
            <div class="hub-brand">&ldquo;ZENITH&rdquo;</div>
            <div class="hub-sub">LOCAL LOOPBACK &bull; INGRESS DISPATCH</div>
            <div class="hub-meta-grid">
              <div class="hub-meta-item">
                <span class="hub-meta-label">UPSTREAM NODES</span>
                <span class="hub-meta-val" id="topo-upstream-nodes">${escapeHtml(linkedLabel)}</span>
              </div>
              <div class="hub-meta-item">
                <span class="hub-meta-label">CACHE DISPATCH</span>
                <span class="hub-meta-val is-neon" id="topo-cache-dispatch">${escapeHtml(cacheLabel)}</span>
              </div>
              <div class="hub-meta-item">
                <span class="hub-meta-label">TOKEN COMPRESSION</span>
                <span class="hub-meta-val is-neon" id="topo-rtk-compression">RTK ACTIVE</span>
              </div>
              <div class="hub-meta-item">
                <span class="hub-meta-label">ROUTER STATUS</span>
                <span class="hub-meta-val" id="topo-hub-status" style="color:var(--text-muted)">IDLE</span>
              </div>
            </div>
            <div class="hub-barcode">
              <div class="bar"></div><div class="bar wide"></div><div class="bar thin"></div>
              <div class="bar wide"></div><div class="bar"></div><div class="bar"></div>
              <div class="bar wide"></div><div class="bar thin"></div><div class="bar"></div>
              <div class="bar wide"></div><div class="bar"></div><div class="bar thin"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
${TOPOLOGY_STYLES}
${TOPOLOGY_SCRIPT}`;
}
