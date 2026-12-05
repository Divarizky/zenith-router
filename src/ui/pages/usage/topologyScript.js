export const TOPOLOGY_SCRIPT = `    <script>
    (function () {
      var scriptEl = document.currentScript;
      var wrap = scriptEl.parentElement.querySelector(".topology-wrap");
      if (!wrap) return;
      var stage = wrap.querySelector("#canvas-stage");
      var svgLayer = wrap.querySelector("#svg-layer");
      var hubContainer = wrap.querySelector("#hub-container");
      if (!stage || !svgLayer || !hubContainer) return;

      var data = JSON.parse(wrap.dataset.topology || '{"nodes":[]}');
      var nodes = data.nodes || [];

      var rawActive = {};
      (data.active || []).forEach(function (p) { rawActive[String(p).toLowerCase()] = true; });
      // Model yang sedang diproses per provider (provider -> [model]); diperbarui tiap polling.
      var activeModelMap = {};
      function normalizeModels(map) {
        var out = {};
        Object.keys(map || {}).forEach(function (k) {
          var list = map[k];
          if (Array.isArray(list) && list.length) out[String(k).toLowerCase()] = list.map(String);
        });
        return out;
      }
      activeModelMap = normalizeModels(data.activeModels);
      var lastProvider = String(data.last || "").toLowerCase();
      var activeSet = {};
      var firstSeen = {};
      var FE_ACTIVE_TIMEOUT_MS = 60000;
      var POLL_MS = 1000;

      function fmt(n) {
        n = Number(n || 0);
        if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
        if (n >= 1000) return (n / 1000).toFixed(1) + "K";
        return String(n);
      }
      function esc(s) {
        return String(s == null ? "" : s)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;")
          .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      }
      function cleanName(raw, id) {
        var key = String(id || "").toLowerCase();
        if (key === "claude" || /claude/i.test(raw || "")) return "CLAUDE CODE";
        var s = String(raw || "");
        s = s.replace(/\s*\([^)]*\)/g, "");
        s = s.replace(/\s+Free\s+Tier/gi, "");
        s = s.replace(/\s+AI\s+Endpoints/gi, "");
        s = s.replace(/\s+Web\s+Chat/gi, "");
        return s.trim() || raw;
      }

      var PROVIDER_META = {
        claude: { label: "CLAUDE CODE", model: "claude-3-7-sonnet", lat: "92ms", tier: "Tier 1 Pro", tilt: "0.8deg", icon: "/providers/claude.png", color: "#ff6b4a" },
        codex: { label: "OPENAI CODEX", model: "o3-mini / codex", lat: "142ms", tier: "Tier 1 Pro", tilt: "-1deg", icon: "/providers/codex.png", color: "#10b981" },
        openai: { label: "OPENAI CODEX", model: "o3-mini / codex", lat: "142ms", tier: "Tier 1 Pro", tilt: "-1deg", icon: "/providers/codex.png", color: "#00f5ff" },
        gemini: { label: "GEMINI", model: "2.0-flash / exp", lat: "84ms", tier: "Tier 1 Free", tilt: "1.2deg", icon: "/providers/antigravity.png", color: "#38bdf8" },
        kiro: { label: "KIRO AI", model: "kiro-reasoning", lat: "210ms", tier: "Tier 2 Cloud", tilt: "-0.8deg", icon: "/providers/kiro.png", color: "#f43f5e" },
        xkiro: { label: "XKIRO", model: "kiro-deep", lat: "195ms", tier: "Tier 2 Cloud", tilt: "0.5deg", icon: "/providers/xkiro.png", color: "#f43f5e" },
        opencode: { label: "OPENCODE FREE", model: "agent-gate 100k", lat: "95ms", tier: "Tier 3 Free", tilt: "1.5deg", icon: "/providers/opencode.png", color: "#ccff00" },
        mimo: { label: "MIMO CODE FREE", model: "mimo-coder-7b", lat: "110ms", tier: "Tier 3 Free", tilt: "-1.5deg", icon: "/providers/commandcode.png", color: "#2dd4bf" },
        cloudflare: { label: "CLOUDFLARE", model: "workers-ai / qwen", lat: "62ms", tier: "Tier 3 Edge", tilt: "0.8deg", icon: "/providers/cline.png", color: "#06b6d4" },
        antigravity: { label: "ANTIGRAVITY", model: "local agent mesh", lat: "14ms", tier: "Local Mesh", tilt: "-1.2deg", icon: "/providers/antigravity.png", color: "#a855f7" },
        ollama: { label: "OLLAMA CLOUD", model: "deepseek-r1:14b", lat: "38ms", tier: "Tier 2 Local", tilt: "1deg", icon: "/providers/ollama.png", color: "#facc15" },
        nvidia: { label: "NVIDIA NIM", model: "llama-3.3-70b", lat: "128ms", tier: "Tier 2 Cloud", tilt: "-0.7deg", icon: "/providers/nvidia.png", color: "#76b900" },
        openrouter: { label: "OPENROUTER", model: "auto-fallback-pool", lat: "160ms", tier: "Tier 2 Fallback", tilt: "1.4deg", icon: "/providers/openrouter.png", color: "#ec4899" },
        glm: { label: "GLM CODING", model: "glm-4-flash", lat: "105ms", tier: "Tier 2 Cloud", tilt: "-0.9deg", icon: "/providers/glm.png" },
        github: { label: "GITHUB COPILOT", model: "claude-3.5-sonnet", lat: "115ms", tier: "Tier 1 Pro", tilt: "1.1deg", icon: "/providers/github.png", color: "#60a5fa" },
        cline: { label: "CLINE", model: "cline-agent", lat: "72ms", tier: "Tier 3 Edge", tilt: "-1.1deg", icon: "/providers/cline.png", color: "#06b6d4" },
        together: { label: "TOGETHER AI", model: "llama-3.3-70b", lat: "135ms", tier: "Tier 2 Cloud", tilt: "0.6deg", icon: "/providers/together.png" },
        nous: { label: "NOUS RESEARCH", model: "hermes-3-70b", lat: "145ms", tier: "Tier 2 Cloud", tilt: "-0.6deg", icon: "/providers/nous.png" },
        commandcode: { label: "COMMAND CODE", model: "command-r-plus", lat: "120ms", tier: "Tier 2 Cloud", tilt: "1.3deg", icon: "/providers/commandcode.png" },
        freebuff: { label: "FREEBUFF", model: "freebuff-fast", lat: "80ms", tier: "Tier 3 Free", tilt: "-1.3deg", icon: "/providers/freebuff.png" },
        ovhcloud: { label: "OVHCLOUD", model: "mistral-small", lat: "110ms", tier: "Tier 3 Free", tilt: "0.9deg", icon: "/providers/ovhcloud.png" },
        kilocode: { label: "KILO CODE", model: "kilo-v1", lat: "125ms", tier: "Tier 2 Cloud", tilt: "-0.5deg", icon: "/providers/kilocode.png" },
        'kilo-free': { label: "KILO FREE", model: "kilo-free-v1", lat: "98ms", tier: "Tier 3 Free", tilt: "1.0deg", icon: "/providers/kilo-free.png" },
        llm7: { label: "LLM7 FREE", model: "llm7-base", lat: "90ms", tier: "Tier 3 Free", tilt: "-1.0deg", icon: "/providers/llm7.png" },
      };

      var TILTS = ["-1deg", "1.2deg", "-0.8deg", "1.5deg", "-1.5deg", "0.8deg", "-1.2deg", "1deg", "-0.7deg", "1.4deg"];
      var SATELLITES = [];

      if (nodes && nodes.length > 0) {
        SATELLITES = nodes.map(function (n, idx) {
          var key = String(n.id).toLowerCase();
          var meta = PROVIDER_META[key] || {};
          var label = (key === "claude" || /claude/i.test(n.name)) ? "CLAUDE CODE" : (meta.label || cleanName(n.name, key).toUpperCase());
          var model = meta.model || (n.noAuth ? "free-tier" : (n.tokens > 0 ? fmt(n.tokens) + " tok" : (n.accounts ? n.accounts + " akun" : "ready")));
          var tier = meta.tier || (n.noAuth ? "Tier 3 Free" : (n.accounts > 1 ? "Tier 1 Pro" : "Tier 2 Cloud"));
          var lat = meta.lat || (Math.max(14, (75 + (idx * 23) % 140)) + "ms");
          var tilt = meta.tilt || TILTS[idx % TILTS.length];
          var icon = n.icon || meta.icon || ("/providers/" + key + ".png");
          var ref = String(idx + 1).padStart(2, "0");
          var pool = n.noAuth ? "KEYLESS FREE"
            : (n.accounts > 1 ? n.accounts + " ACCTS POOL"
            : (n.accounts === 1 ? "1 ACCT POOL" : "DIRECT POOL"));
          return { id: key, label: label, model: model, lat: lat, tier: tier, tilt: tilt, icon: icon, ref: ref, pool: pool };
        });
      } else {
        SATELLITES = [
          { id: 'codex', label: 'OPENAI CODEX', model: 'o3-mini / codex', lat: '142ms', tier: 'Tier 1 Pro', tilt: '-1deg', icon: '/providers/codex.png', ref: '01' },
          { id: 'gemini', label: 'GEMINI', model: '2.0-flash / exp', lat: '84ms', tier: 'Tier 1 Free', tilt: '1.2deg', icon: '/providers/antigravity.png', ref: '02' },
          { id: 'kiro', label: 'KIRO AI', model: 'kiro-reasoning', lat: '210ms', tier: 'Tier 2 Cloud', tilt: '-0.8deg', icon: '/providers/kiro.png', ref: '03' },
          { id: 'opencode', label: 'OPENCODE FREE', model: 'agent-gate 100k', lat: '95ms', tier: 'Tier 3 Free', tilt: '1.5deg', icon: '/providers/opencode.png', ref: '04' },
          { id: 'mimo', label: 'MIMO CODE FREE', model: 'mimo-coder-7b', lat: '110ms', tier: 'Tier 3 Free', tilt: '-1.5deg', icon: '/providers/commandcode.png', ref: '05' },
          { id: 'claude', label: 'CLAUDE CODE', model: 'claude-3-7-sonnet', lat: '92ms', tier: 'Tier 1 Pro', tilt: '0.8deg', icon: '/providers/claude.png', ref: '06' },
          { id: 'antigravity', label: 'ANTIGRAVITY', model: 'local agent mesh', lat: '14ms', tier: 'Local Mesh', tilt: '-1.2deg', icon: '/providers/antigravity.png', ref: '07' },
          { id: 'ollama', label: 'OLLAMA CLOUD', model: 'deepseek-r1:14b', lat: '38ms', tier: 'Tier 2 Local', tilt: '1deg', icon: '/providers/ollama.png', ref: '08' },
          { id: 'nvidia', label: 'NVIDIA NIM', model: 'llama-3.3-70b', lat: '128ms', tier: 'Tier 2 Cloud', tilt: '-0.7deg', icon: '/providers/nvidia.png', ref: '09' },
          { id: 'openrouter', label: 'OPENROUTER', model: 'auto-fallback-pool', lat: '160ms', tier: 'Tier 2 Fallback', tilt: '1.4deg', icon: '/providers/openrouter.png', ref: '10' }
        ];
      }

      // Palet aksen cyber neon khas per provider/tier dengan rotasi fallback vibrant.
      var TIER_PALETTE = [
        { re: /local/i, colors: ["#a855f7", "#00f5ff", "#2dd4bf"] },
        { re: /tier\s*1/i, colors: ["#ff6b4a", "#10b981", "#38bdf8", "#60a5fa", "#facc15"] },
        { re: /tier\s*2/i, colors: ["#c084fc", "#fb923c", "#34d399", "#f43f5e", "#ec4899"] },
        { re: /tier\s*3|free|edge/i, colors: ["#ccff00", "#34d399", "#2dd4bf", "#06b6d4", "#00f5ff"] }
      ];
      var FALLBACK_COLORS = ["#c084fc", "#fb923c", "#34d399", "#f43f5e", "#00f5ff"];
      function providerSignatureColor(sat) {
        var key = String((sat && sat.id) || "").toLowerCase();
        var meta = PROVIDER_META[key] || {};
        if (meta.color) return meta.color;
        if (/claude/.test(key)) return "#ff6b4a";
        if (/codex/.test(key)) return "#10b981";
        if (/openai/.test(key)) return "#00f5ff";
        if (/gemini/.test(key)) return "#38bdf8";
        if (/kiro/.test(key)) return "#f43f5e";
        if (/antigravity/.test(key)) return "#a855f7";
        if (/opencode|^free$/.test(key)) return "#ccff00";
        if (/mimo/.test(key)) return "#2dd4bf";
        if (/nvidia/.test(key)) return "#76b900";
        if (/ollama/.test(key)) return "#facc15";
        if (/openrouter/.test(key)) return "#ec4899";
        if (/github|copilot/.test(key)) return "#60a5fa";
        if (/cline|edge|cloudflare/.test(key)) return "#06b6d4";
        return null;
      }
      function accentFor(sat, idx) {
        var sig = providerSignatureColor(sat);
        if (sig) return sig;
        var tier = String((sat && sat.tier) || "");
        var entry = null;
        for (var t = 0; t < TIER_PALETTE.length; t++) {
          if (TIER_PALETTE[t].re.test(tier)) { entry = TIER_PALETTE[t]; break; }
        }
        var colors = entry ? entry.colors : FALLBACK_COLORS;
        return colors[Math.abs(Number(idx || 0)) % colors.length];
      }

      // Pemetaan warna kontras komplementer antara dots line kabel aktif dan partikel beacon.
      var PACKET_CONTRAST_MAP = {
        "#00f5ff": "#ff7a00",
        "#38bdf8": "#ff7a00",
        "#60a5fa": "#facc15",
        "#06b6d4": "#ff7a00",
        "#2dd4bf": "#ff2a85",
        "#ccff00": "#ff2a85",
        "#10b981": "#ff2a85",
        "#76b900": "#00f5ff",
        "#34d399": "#ff2a85",
        "#ff6b4a": "#00f5ff",
        "#f43f5e": "#34d399",
        "#ec4899": "#ccff00",
        "#fb923c": "#00f5ff",
        "#a855f7": "#ccff00",
        "#c084fc": "#ccff00",
        "#facc15": "#00f5ff"
      };
      function packetColorForWire(wireColor) {
        var key = String(wireColor || "").trim().toLowerCase();
        if (PACKET_CONTRAST_MAP[key]) return PACKET_CONTRAST_MAP[key];
        var m = /^#([0-9a-f]{6})$/.exec(key);
        if (!m) return "#ff2a85";
        var n = parseInt(m[1], 16);
        var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b);
        var d = max - min;
        var h = 0;
        if (d > 0) {
          if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
          else if (max === g) h = ((b - r) / d + 2) * 60;
          else h = ((r - g) / d + 4) * 60;
        }
        if (h >= 165 && h < 255) return "#ff7a00";
        if (h >= 65 && h < 165) return "#ff2a85";
        if (h >= 255 && h < 315) return "#ccff00";
        return "#00f5ff";
      }

      var SVG_NS = "http://www.w3.org/2000/svg";
      // Tiga beacon diamond berputar (diameter 9.6-11.2px) dengan jeda bertingkat.
      var PACKETS = [
        { radius: 4.8, delay: 0 },
        { radius: 5.6, delay: 0.35 },
        { radius: 4.8, delay: 0.7 }
      ];
      function addPackets(pathData, wireColor) {
        var packetColor = packetColorForWire(wireColor);
        PACKETS.forEach(function (pk) {
          var g = document.createElementNS(SVG_NS, "g");
          g.setAttribute("class", "flow-packet-beacon");

          var halo = document.createElementNS(SVG_NS, "circle");
          halo.setAttribute("r", String(pk.radius + 3.2));
          halo.setAttribute("class", "flow-packet-halo");
          halo.style.fill = packetColor;

          var r = pk.radius;
          var diamond = document.createElementNS(SVG_NS, "polygon");
          diamond.setAttribute("points", "0," + (-r) + " " + r + ",0 0," + r + " " + (-r) + ",0");
          diamond.setAttribute("class", "flow-packet");
          diamond.style.fill = packetColor;

          var spin = document.createElementNS(SVG_NS, "animateTransform");
          spin.setAttribute("attributeName", "transform");
          spin.setAttribute("type", "rotate");
          spin.setAttribute("from", "0");
          spin.setAttribute("to", "360");
          spin.setAttribute("dur", "1.4s");
          spin.setAttribute("repeatCount", "indefinite");
          diamond.appendChild(spin);

          var core = document.createElementNS(SVG_NS, "circle");
          core.setAttribute("r", "1.8");
          core.setAttribute("class", "flow-packet-core");

          var anim = document.createElementNS(SVG_NS, "animateMotion");
          anim.setAttribute("path", pathData);
          anim.setAttribute("dur", "1.15s");
          if (pk.delay > 0) anim.setAttribute("begin", pk.delay + "s");
          anim.setAttribute("repeatCount", "indefinite");

          g.appendChild(halo);
          g.appendChild(diamond);
          g.appendChild(core);
          g.appendChild(anim);
          svgLayer.appendChild(g);
        });
      }

      // Skala kartu turun perlahan saat provider bertambah: 0.80 - 1.05.
      function scaleFor(count) {
        var raw = 1.05 - Math.max(0, count - 4) * 0.025;
        return Math.max(0.8, Math.min(1.05, raw));
      }

      function renderTopology() {
        wrap.querySelectorAll(".satellite-card").forEach(function (el) { el.remove(); });
        svgLayer.innerHTML = '<defs><filter id="topo-glow-0"><feGaussianBlur in="SourceGraphic" stdDeviation="3"/></filter></defs>';

        var width = stage.clientWidth || 1000;
        var height = stage.clientHeight || 560;
        if (width < 620) width = 620;
        var centerX = width / 2;
        var centerY = height / 2;

        hubContainer.style.left = centerX + "px";
        hubContainer.style.top = centerY + "px";

        var n = SATELLITES.length;
        if (n === 0) return;
        var scale = scaleFor(n);
        // Ukuran kartu nyata: lebar 175px, tinggi perkiraan 92px, dikali skala.
        var cardW = 175 * scale;
        var cardH = 92 * scale;
        var pad = 12;
        // Radius adaptif dari ukuran kanvas: kartu tetap di dalam stage.
        var radiusX = Math.max(0, Math.min(width * 0.42, width / 2 - cardW / 2 - pad));
        var radiusY = Math.max(0, Math.min(height * 0.40, height / 2 - cardH / 2 - pad));
        var step = 2 * Math.PI / n;

        var firstActiveAccent = null;
        var activePackets = [];

        SATELLITES.forEach(function (sat, i) {
          var angle = (i * step) - (Math.PI / 10);
          var x = centerX + radiusX * Math.cos(angle);
          var y = centerY + radiusY * Math.sin(angle);
          // Clamp agar kartu tidak keluar kanvas.
          x = Math.max(cardW / 2 + 4, Math.min(width - cardW / 2 - 4, x));
          y = Math.max(cardH / 2 + 4, Math.min(height - cardH / 2 - 4, y));

          var cpX = centerX + (x - centerX) * 0.60;
          var cpY = centerY + (y - centerY) * 0.40;
          var d = "M " + centerX + " " + centerY + " Q " + cpX + " " + cpY + " " + x + " " + y;

          var isActive = !!activeSet[sat.id];
          var isLast = !isActive && sat.id === lastProvider;
          var accent = accentFor(sat, i);
          if (isActive && !firstActiveAccent) firstActiveAccent = accent;

          if (isActive) {
            var casing = document.createElementNS(SVG_NS, "path");
            casing.setAttribute("d", d);
            casing.setAttribute("class", "connector-wire-casing");
            casing.style.setProperty("--wire-color", accent);
            svgLayer.appendChild(casing);
          }

          var wireCls = "connector-wire" + (isActive ? " active-wire" : (isLast ? " last-wire" : ""));
          var path = document.createElementNS(SVG_NS, "path");
          path.setAttribute("d", d);
          path.setAttribute("class", wireCls);
          path.setAttribute("id", "wire-" + sat.id);
          if (isActive) path.style.setProperty("--wire-color", accent);
          svgLayer.appendChild(path);

          if (isActive) activePackets.push({ d: d, accent: accent });

          var cardCls = "satellite-card topo-node" + (isActive ? " is-active" : (isLast ? " is-last" : ""));
          var card = document.createElement("div");
          card.className = cardCls;
          card.id = "sat-" + sat.id;
          card.style.left = x + "px";
          card.style.top = y + "px";
          card.style.setProperty("--angle-tilt", sat.tilt || "0deg");
          card.style.setProperty("--sat-scale", String(scale.toFixed(3)));
          card.style.setProperty("--sat-accent", accent);
          card.style.setProperty("--glow-color", accent);

          var chipText = sat.pool || "DIRECT POOL";

          card.innerHTML =
            '<div class="card-top-row">' +
              '<span class="card-ref">[REF.' + esc(sat.ref) + ']</span>' +
              '<span class="card-tier">' + esc(sat.tier) + '</span>' +
            '</div>' +
            '<div class="card-mid-row">' +
              (sat.icon
                ? '<div class="card-icon-box"><img src="' + esc(sat.icon) + '" class="card-provider-img" alt=""/></div>'
                : '') +
              '<div class="card-title">&ldquo;' + esc(sat.label.toUpperCase()) + '&rdquo;</div>' +
            '</div>' +
            '<div class="card-bottom-row">' +
              '<span class="pill-chip topo-node-chip">' + esc(chipText) + '</span>' +
              '<span class="lat-tag">' + esc(sat.lat) + '</span>' +
            '</div>';

          // Handler dipasang lewat DOM agar tidak ada kutip di dalam atribut HTML.
          var iconImg = card.querySelector(".card-provider-img");
          if (iconImg) {
            iconImg.addEventListener("error", function () {
              if (iconImg.parentElement) iconImg.parentElement.style.display = "none";
            });
          }
          stage.appendChild(card);
        });

        activePackets.forEach(function (pkt) {
          addPackets(pkt.d, pkt.accent);
        });
        if (firstActiveAccent) {
          hubContainer.style.setProperty("--router-glow", firstActiveAccent);
        } else {
          hubContainer.style.removeProperty("--router-glow");
        }
      }

      function computeActive() {
        var now = Date.now();
        var k;
        for (k in rawActive) if (!firstSeen[k]) firstSeen[k] = now;
        for (k in firstSeen) if (!rawActive[k]) delete firstSeen[k];
        activeSet = {};
        for (k in rawActive) if (now - firstSeen[k] < FE_ACTIVE_TIMEOUT_MS) activeSet[k] = true;
      }

      function apply() {
        computeActive();
        var keys = Object.keys(activeSet);
        var activeCount = keys.length;
        var powering = activeCount > 0;
        var routerCls = powering ? "hub-container topo-router is-powering" : "hub-container topo-router";
        if (hubContainer.className !== routerCls) hubContainer.className = routerCls;
        var statusEl = document.getElementById("topo-hub-status");
        if (statusEl) {
          if (powering) {
            statusEl.textContent = activeCount + " RUNNING";
            statusEl.className = "hub-meta-val is-running";
            statusEl.style.removeProperty("color");
          } else {
            statusEl.textContent = "IDLE";
            statusEl.className = "hub-meta-val";
            statusEl.style.color = "var(--text-muted)";
          }
        }
        renderTopology();
      }

      function poll() {
        fetch("/api/topology/active", { cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (next) {
            if (!next) return;
            rawActive = {};
            (next.active || []).forEach(function (p) { rawActive[String(p).toLowerCase()] = true; });
            activeModelMap = normalizeModels(next.models);
            lastProvider = String(next.last || "").toLowerCase();
            apply();
          })
          .catch(function () {});
      }

      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", apply);
      } else {
        requestAnimationFrame(apply);
      }
      window.addEventListener("resize", renderTopology);
      var ro = null;
      if (window.ResizeObserver) {
        ro = new ResizeObserver(function () {
          renderTopology();
        });
        ro.observe(stage);
      }
      var tickTimer = setInterval(function () {
        if (document.hidden) apply();
        else poll();
      }, POLL_MS);
      var onVisible = function () { if (!document.hidden) poll(); };
      document.addEventListener("visibilitychange", onVisible);
      if (window.__zrSwapCleanups) {
        window.__zrSwapCleanups.push(function () {
          clearInterval(tickTimer);
          if (ro) ro.disconnect();
          window.removeEventListener("resize", renderTopology);
          document.removeEventListener("visibilitychange", onVisible);
        });
      }
    })();
    </script>`;
