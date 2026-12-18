export const TOPOLOGY_STYLES = `    <style>
      .topology-legend {
        grid-column: 1;
        grid-row: 2;
        display: flex;
        flex-wrap: wrap;
        gap: 8px 20px;
        margin-top: 10px;
        font-size: 12px;
        font-weight: 700;
        color: var(--text-muted);
      }
      .topology-legend .dot { display: inline-block; width: 12px; height: 12px; border-radius: 0; margin-right: 6px; border: var(--bw) solid var(--text); vertical-align: -1px; }
      .topology-legend .dot-router { background: var(--text); }
      .topology-legend .dot-active { background: linear-gradient(135deg, #ff6b4a 0%, #38bdf8 50%, #ccff00 100%); }
      .topology-legend .dot-last { background: #fde047; }
      .topology-legend .dot-idle { background: var(--surface-3); }
      .topo-node text { font-family: inherit; }

      .topo-layout {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 300px;
        grid-template-rows: 1fr auto;
        column-gap: 16px;
        row-gap: 8px;
        align-items: stretch;
      }
      .topo-main {
        grid-column: 1;
        grid-row: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        height: 100%;
      }
      .topology-wrap {
        flex: 1;
        display: flex;
        flex-direction: column;
        height: 100%;
      }
      .recent-panel {
        grid-column: 2;
        grid-row: 1;
        width: 300px;
        display: flex;
        flex-direction: column;
        background: var(--surface);
        border: var(--bw) solid var(--text);
        box-shadow: 3px 3px 0 var(--shadow-ink);
        border-radius: 0;
        padding: 0.75rem 0.85rem;
        height: 100%;
      }
      .recent-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 0.8rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-subtle); padding-bottom: 0.6rem; border-bottom: var(--bw) solid var(--border-subtle); flex-shrink: 0; }
      .recent-body { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
      .recent-list { list-style: none; margin: 0; padding: 0.35rem 0 0; overflow-y: auto; min-height: 0; }
      .recent-item { padding: 0.5rem 0; border-bottom: var(--bw) solid var(--border-subtle); }
      .recent-item:last-child { border-bottom: none; }
      .recent-line { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .recent-model { font-size: 0.8rem; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .recent-when { font-size: var(--text-xs); color: var(--text-subtle); flex-shrink: 0; }
      .recent-io { font-size: var(--text-xs); color: var(--text-muted); margin-top: 2px; }
      .recent-empty { font-size: 0.8rem; color: var(--text-muted); padding: 1rem 0; text-align: center; }
      .recent-item-new { animation: recent-flash 1.2s ease-out; }
      @keyframes recent-flash { from { background: var(--accent-soft, rgba(10,10,10,0.06)); } to { background: transparent; } }
      @media (max-width: 1100px) {
        .topo-layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto auto; }
        .topo-main { grid-column: 1; grid-row: 1; height: auto; }
        .topology-legend { grid-column: 1; grid-row: 2; }
        .recent-panel { grid-column: 1; grid-row: 3; width: 100%; height: auto; }
      }
      .quota-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
      @media (max-width: 760px) {
        .quota-grid { grid-template-columns: minmax(0, 1fr); }
        /* Peta topologi tetap terbaca di ponsel: kanvas dipertahankan lebarnya, wadahnya yang di-scroll. */
        .topology-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .topology-canvas { min-width: 620px; }
      }

      /* ==========================================================================
         Industrial Telemetry Rack & Swiss Punk Neo-brutalism Components
         Dual-theme calibrated: Obsidian Dark & Crisp White
         ========================================================================== */

      .editorial-section {
        position: relative;
        margin-top: 1.25rem;
      }


      /* Duct-Tape Tags & Cargo Tags */
      .duct-tape-tag {
        display: inline-flex;
        align-items: center;
        background: #09090b;
        color: #ffffff;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: var(--text-xs);
        font-weight: 900;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        padding: 2px 7px;
        border: 1px solid #09090b;
        box-shadow: 1px 1px 0 var(--shadow-ink);
        white-space: nowrap;
      }
      [data-theme="dark"] .duct-tape-tag {
        background: #f4f4f6;
        color: #09090b;
        border-color: #f4f4f6;
        box-shadow: 1px 1px 0 #000000;
      }

      .cargo-tag {
        display: inline-flex;
        align-items: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: var(--text-xs);
        font-weight: 800;
        letter-spacing: 0.06em;
        color: var(--text-subtle);
        background: var(--surface-2);
        border: 1px solid var(--border-subtle);
        padding: 2px 6px;
        white-space: nowrap;
      }

      /* Mini Barcode Graphic */
      .mini-barcode {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        height: 12px;
        opacity: 0.55;
      }
      .mini-barcode i {
        display: inline-block;
        height: 100%;
        background: currentColor;
        color: var(--text);
        width: 1px;
      }
      .mini-barcode i.w { width: 2.5px; }
      .mini-barcode i.m { width: 1.5px; }

      /* Hardware Screws */
      .hw-screw {
        position: absolute;
        width: 7px;
        height: 7px;
        background: var(--surface-3);
        border: 1px solid var(--border);
        box-sizing: border-box;
        z-index: 3;
      }
      .hw-screw::before {
        content: "";
        position: absolute;
        top: 2px;
        left: 1px;
        right: 1px;
        height: 1px;
        background: var(--border);
      }
      .hw-screw-tl { top: 4px; left: 4px; }
      .hw-screw-tr { top: 4px; right: 4px; }
      .hw-screw-bl { bottom: 4px; left: 4px; }
      .hw-screw-br { bottom: 4px; right: 4px; }

      /* Section 1: Telemetry Rack Strip */
      .telemetry-strip {
        background: var(--surface);
        border: var(--bw) solid var(--text);
        box-shadow: 4px 4px 0 var(--shadow-ink);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .telemetry-strip-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 7px 12px;
        background: var(--surface-2);
        border-bottom: var(--bw) solid var(--text);
      }
      .telemetry-strip-header-left {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .telemetry-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        background: transparent;
      }
      .telemetry-cell {
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        border-right: 1.5px dashed var(--border-subtle);
        min-width: 0;
        position: relative;
        background: var(--surface);
      }
      .telemetry-cell:nth-child(3n),
      .telemetry-cell:last-child {
        border-right: none;
      }
      .telemetry-cell:nth-child(-n+3) {
        border-bottom: 1.5px dashed var(--border-subtle);
      }
      .telemetry-cell-label {
        font-size: var(--text-xs);
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--text-muted);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .telemetry-cell-value {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 1.45rem;
        font-weight: 900;
        letter-spacing: -0.03em;
        line-height: 1.15;
        color: var(--text);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .telemetry-cell-sub {
        font-size: var(--text-xs);
        color: var(--text-subtle);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .telemetry-cell.is-highlight {
        background: var(--surface-2);
      }
      .telemetry-cell.is-highlight .telemetry-cell-value {
        color: #047857;
      }
      [data-theme="dark"] .telemetry-cell.is-highlight .telemetry-cell-value {
        color: #6ee7b7;
      }
      .hit-tag {
        display: inline-flex;
        align-items: center;
        background: #ccff00;
        color: #09090b;
        border: 1px solid #09090b;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 0.65rem;
        font-weight: 900;
        letter-spacing: 0.04em;
        padding: 1px 5px;
        box-shadow: 1px 1px 0 #09090b;
        line-height: 1.2;
      }

      @media (max-width: 900px) {
        .telemetry-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .telemetry-cell:nth-child(3n) {
          border-right: 1.5px dashed var(--border-subtle);
        }
        .telemetry-cell:nth-child(2n),
        .telemetry-cell:last-child {
          border-right: none;
        }
        .telemetry-cell:nth-child(-n+4) {
          border-bottom: 1.5px dashed var(--border-subtle);
        }
      }

      @media (max-width: 420px) {
        .telemetry-grid { grid-template-columns: 1fr; }
        .telemetry-cell { border-right: none; border-bottom: 1.5px dashed var(--border-subtle); }
        .telemetry-cell:last-child { border-bottom: none; }
      }

      /* Section 2: Quota Channel Rack */
      .channels-section {
        background: var(--surface);
        border: var(--bw) solid var(--text);
        box-shadow: 4px 4px 0 var(--shadow-ink);
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .channels-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding-bottom: 10px;
        border-bottom: 1.5px dashed var(--border-subtle);
      }
      .channels-header-left {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .channels-title-row {
        display: flex;
        align-items: baseline;
        gap: 8px;
        flex-wrap: wrap;
      }
      .channels-title-row h3 {
        margin: 0;
        font-size: 1.05rem;
        font-weight: 900;
        letter-spacing: -0.01em;
        text-transform: uppercase;
      }
      .btn-sync-all {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: #ccff00;
        color: #09090b;
        border: 2px solid #09090b;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: var(--text-xs);
        font-weight: 900;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        padding: 5px 12px;
        box-shadow: 2px 2px 0 var(--shadow-ink);
        cursor: pointer;
        transition: transform 0.05s ease, box-shadow 0.05s ease;
      }
      .btn-sync-all:hover {
        background: #bbf400;
      }
      .btn-sync-all:active {
        transform: translate(2px, 2px);
        box-shadow: none;
      }

      .quota-card {
        position: relative;
        background: var(--surface);
        border: var(--bw) solid var(--text);
        border-radius: 0;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        box-shadow: 4px 4px 0 var(--shadow-ink);
      }
      .q-meta-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding-bottom: 4px;
      }
      .q-meta-bar-left {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .q-meta-bar-right {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .q-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-bottom: 8px;
        border-bottom: 1.5px dashed var(--border-subtle);
      }
      .q-head-left {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        flex: 1;
      }
      .q-icon {
        width: 34px;
        height: 34px;
        flex-shrink: 0;
        border-radius: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        background: var(--logo-tile);
        border: var(--bw) solid var(--border);
        font-size: var(--text-xs);
        font-weight: 900;
        color: var(--text);
      }
      .q-name {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
        flex: 1;
      }
      .q-name strong {
        font-size: 0.95rem;
        font-weight: 900;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        letter-spacing: -0.01em;
      }
      .q-name-badges {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }

      /* Segmented Physical VU Meter */
      .q-body {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .q-row {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 4px 0;
      }
      .q-row-top {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 8px;
        font-size: var(--text-xs);
      }
      .q-label {
        font-weight: 700;
        color: var(--text);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .q-meta {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: var(--text-xs);
        color: var(--text-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        flex-shrink: 1;
        min-width: 0;
      }
      .vu-meter {
        display: grid;
        grid-template-columns: repeat(14, 1fr);
        gap: 3px;
        height: 11px;
        width: 100%;
        margin-top: 1px;
        margin-bottom: 2px;
      }
      .vu-seg {
        height: 100%;
        background: var(--surface-2);
        border: 1px solid var(--border-subtle);
        box-sizing: border-box;
      }
      .vu-seg.on.tone-ok {
        background: #10b981;
        border-color: #09090b;
      }
      [data-theme="dark"] .vu-seg.on.tone-ok {
        background: #6ee7b7;
        border-color: #71717a;
      }
      .vu-seg.on.tone-warn {
        background: #eab308;
        border-color: #09090b;
      }
      [data-theme="dark"] .vu-seg.on.tone-warn {
        background: #fde047;
        border-color: #71717a;
      }
      .vu-seg.on.tone-bad {
        background: #ef4444;
        border-color: #09090b;
      }
      [data-theme="dark"] .vu-seg.on.tone-bad {
        background: #ff6b4a;
        border-color: #71717a;
      }

      /* Fallback bar */
      .q-bar {
        height: 10px;
        border-radius: 0;
        background: var(--surface-2);
        border: var(--bw) solid var(--text);
        overflow: hidden;
      }
      .q-bar i {
        display: block;
        height: 100%;
        border-radius: 0;
        transition: width 0.3s ease;
      }
      .q-bar i.q-ok { background: #10b981; }
      [data-theme="dark"] .q-bar i.q-ok { background: #6ee7b7; }
      .q-bar i.q-warn { background: #eab308; }
      [data-theme="dark"] .q-bar i.q-warn { background: #fde047; }
      .q-bar i.q-bad { background: #ef4444; }
      [data-theme="dark"] .q-bar i.q-bad { background: #ff6b4a; }

      .q-more {
        font-size: var(--text-xs);
        margin-top: 4px;
      }
      .q-more summary {
        cursor: pointer;
        font-weight: 700;
        color: var(--text-muted);
        list-style: none;
        padding: 4px 6px;
        background: var(--surface-2);
        border: 1px dashed var(--border-subtle);
      }
      .q-more summary::-webkit-details-marker { display: none; }
      .q-more summary::before { content: "+ "; font-weight: 900; }
      .q-more[open] summary::before { content: "\\2212 "; }
      .q-more summary:hover { color: var(--text); background: var(--bg-hover); }
      .q-more .q-rows {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding-top: 8px;
      }
      .q-levels {
        display: flex;
        flex-wrap: wrap;
        gap: 3px 8px;
        font-size: var(--text-xs);
        color: var(--text-subtle);
        margin-top: 2px;
      }
      .q-levels span {
        white-space: nowrap;
        background: var(--surface-2);
        padding: 1px 5px;
        border: 1px solid var(--border-subtle);
      }
      .q-levels b {
        font-weight: 700;
        color: var(--text);
      }
      .q-levels b.q-bad {
        color: #ef4444;
      }
      [data-theme="dark"] .q-levels b.q-bad {
        color: #ff6b4a;
      }

      .q-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: auto;
        padding-top: 8px;
        border-top: 1.5px dashed var(--border-subtle);
      }
      .q-updated {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: var(--text-xs);
        color: var(--text-subtle);
      }
      .btn-sync-channel {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: var(--surface);
        color: var(--text);
        border: var(--bw) solid var(--text);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: var(--text-xs);
        font-weight: 900;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        padding: 4px 9px;
        box-shadow: 2px 2px 0 var(--shadow-ink);
        cursor: pointer;
        transition: transform 0.05s ease, box-shadow 0.05s ease;
      }
      .btn-sync-channel:hover {
        background: var(--surface-2);
      }
      .btn-sync-channel:active {
        transform: translate(2px, 2px);
        box-shadow: none;
      }

      /* Section 3: Editorial Ledger Tables */
      .ledgers-grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 16px;
      }
      .ledger-card {
        background: var(--surface);
        border: var(--bw) solid var(--text);
        box-shadow: 4px 4px 0 var(--shadow-ink);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .ledger-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 12px;
        background: var(--surface-2);
        border-bottom: var(--bw) solid var(--text);
      }
      .ledger-header-left {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ledger-title {
        font-size: 0.88rem;
        font-weight: 900;
        letter-spacing: -0.01em;
        text-transform: uppercase;
        color: var(--text);
      }
      .ledger-table-wrap {
        overflow-x: auto;
      }
      .ledger-table {
        width: 100%;
        border-collapse: collapse;
      }
      .ledger-table th {
        font-size: var(--text-xs);
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--text-subtle);
        background: var(--surface);
        border-bottom: var(--bw) solid var(--text);
        padding: 7px 10px;
        text-align: left;
      }
      .ledger-table th.num,
      .ledger-table td.num {
        text-align: right;
      }
      .ledger-table td {
        padding: 8px 10px;
        border-bottom: 1px dashed var(--border-subtle);
        font-size: var(--text-xs);
        vertical-align: middle;
      }
      .ledger-table tr:last-child td {
        border-bottom: none;
      }
      .ledger-tokens-cell {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
      }
      .sparkbar-track {
        width: 54px;
        height: 7px;
        background: var(--surface-2);
        border: 1px solid var(--border);
        overflow: hidden;
        flex-shrink: 0;
      }
      .sparkbar-fill {
        height: 100%;
        background: #10b981;
      }
      [data-theme="dark"] .sparkbar-fill {
        background: #6ee7b7;
      }
      .sparkbar-fill.fill-acct {
        background: #0284c7;
      }
      [data-theme="dark"] .sparkbar-fill.fill-acct {
        background: #38bdf8;
      }


      /* Deconstructivist Editorial Topology Stage */
      .canvas-stage {
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 560px;
        flex: 1;
        background: var(--surface);
        border: var(--bw) solid var(--text);
        box-shadow: 3px 3px 0 var(--shadow-ink);
        overflow: hidden;
        display: flex;
        justify-content: center;
        align-items: center;
      }

      .editorial-grid-lines {
        position: absolute;
        inset: 0;
        pointer-events: none;
        background-image:
          linear-gradient(to right, rgba(0,0,0,0.04) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(0,0,0,0.04) 1px, transparent 1px);
        background-size: 36px 36px;
        z-index: 1;
      }

      [data-theme="dark"] .editorial-grid-lines,
      body.dark-mode .editorial-grid-lines {
        background-image:
          linear-gradient(to right, rgba(255,255,255,0.05) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(255,255,255,0.05) 1px, transparent 1px);
      }

      .crop-mark {
        position: absolute;
        font-family: monospace;
        font-size: 13px;
        color: var(--border);
        opacity: 0.45;
        pointer-events: none;
        z-index: 2;
      }
      .crop-tl { top: 8px; left: 8px; }
      .crop-tr { top: 8px; right: 8px; }
      .crop-bl { bottom: 8px; left: 8px; }
      .crop-br { bottom: 8px; right: 8px; }

      .svg-layer {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        z-index: 2;
      }

      .connector-wire {
        fill: none;
        stroke: var(--line, var(--border));
        stroke-width: 1.8px;
        stroke-dasharray: 3 3;
        transition: stroke 0.2s ease, stroke-width 0.2s ease;
      }

      .connector-wire.last-wire {
        stroke: #fde047;
        stroke-width: 2.5px;
        stroke-dasharray: none;
      }

      .connector-wire-casing {
        fill: none;
        stroke: #0a0a0a;
        stroke-width: 7px;
        stroke-dasharray: 8 6;
        stroke-linecap: round;
        animation: wireMarquee 0.6s linear infinite;
      }

      [data-theme="dark"] .connector-wire-casing {
        stroke: var(--wire-color, var(--accent-lime, #ccff00));
        stroke-width: 10px;
        stroke-dasharray: none;
        opacity: 0.24;
        animation: none;
        filter: url(#topo-glow-0);
      }

      .connector-wire.active-wire {
        stroke-width: 4px;
        stroke-dasharray: 8 6;
        stroke-linecap: round;
        animation: wireMarquee 0.6s linear infinite;
      }

      :root:not([data-theme="dark"]) .connector-wire.active-wire {
        stroke: var(--wire-color, #000000);
      }

      [data-theme="dark"] .connector-wire.active-wire {
        stroke: var(--wire-color, var(--accent-lime, #ccff00));
      }

      @keyframes wireMarquee {
        to {
          stroke-dashoffset: -28;
        }
      }

      .hub-container {
        position: absolute;
        z-index: 10;
        transform: translate(-50%, -50%);
        cursor: default;
      }

      .hub-box {
        background: var(--surface);
        border: var(--bw-thick) solid var(--border);
        box-shadow: var(--hard-lg);
        padding: 1.25rem 1.75rem;
        position: relative;
        text-align: center;
        min-width: 220px;
      }

      .hub-duct-tape {
        position: absolute;
        top: -14px;
        right: -16px;
        background: var(--accent-lime);
        color: #000000;
        font-family: 'JetBrains Mono', monospace;
        font-size: 11px;
        font-weight: 900;
        letter-spacing: 0.05em;
        padding: 0.2rem 0.65rem;
        border: 1.5px solid #000000;
        box-shadow: 2px 2px 0 #000000;
        transform: rotate(4deg);
        white-space: nowrap;
      }

      .hub-brand {
        font-family: 'Space Grotesk', -apple-system, sans-serif;
        font-size: 1.6rem;
        font-weight: 900;
        letter-spacing: -0.04em;
        line-height: 1;
        margin-bottom: 0.35rem;
      }

      .hub-sub {
        font-family: 'JetBrains Mono', monospace;
        font-size: 11px;
        color: var(--text-muted);
        font-weight: 700;
        margin-bottom: 0.65rem;
      }

      .hub-meta-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 0.35rem;
        border-top: 1.5px solid var(--border);
        padding-top: 0.5rem;
        font-family: 'JetBrains Mono', monospace;
        font-size: 0.65rem;
        text-align: left;
      }

      .hub-meta-item {
        display: flex;
        flex-direction: column;
      }

      .hub-meta-label {
        opacity: 0.65;
        font-size: 9px;
      }

      .hub-meta-val {
        font-weight: 800;
      }

      .hub-meta-val.is-neon {
        color: var(--outline-green, #15803d);
        text-shadow: none;
      }

      [data-theme="dark"] .hub-meta-val.is-neon {
        color: var(--accent-lime, #ccff00);
        text-shadow: 0 0 6px rgba(204, 255, 0, 0.55);
      }

      .hub-meta-val.is-running {
        color: var(--outline-green, #15803d);
        text-shadow: none;
      }

      [data-theme="dark"] .hub-meta-val.is-running {
        color: var(--success, #86efac);
        text-shadow: 0 0 6px rgba(134, 239, 172, 0.55);
      }

      .hub-barcode {
        margin-top: 0.5rem;
        display: flex;
        justify-content: center;
        gap: 2px;
        height: 12px;
        opacity: 0.85;
      }
      .bar { background: var(--border); width: 2px; height: 100%; }
      .bar.wide { width: 4px; }
      .bar.thin { width: 1px; }

      .satellite-card {
        position: absolute;
        z-index: 8;
        transform: translate(-50%, -50%) rotate(var(--angle-tilt, 0deg));
        background: var(--surface);
        border: var(--bw) solid var(--border);
        box-shadow: var(--hard-sm);
        padding: 0.65rem 0.9rem;
        display: flex;
        flex-direction: column;
        gap: 0.25rem;
        transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        min-width: 175px;
        max-width: 190px;
        cursor: default;
        --sat-scale: 1;
        --sat-accent: #ccff00;
        --glow-color: rgba(204, 255, 0, 0.45);
        transform: translate(-50%, -50%) rotate(var(--angle-tilt, 0deg)) scale(var(--sat-scale));
      }

      /* Active Route: Dynamic per-provider cyber accent & aura */
      .satellite-card.is-active {
        background: color-mix(in srgb, var(--sat-accent, #ccff00) 15%, var(--surface)) !important;
        color: var(--text) !important;
        border-color: var(--sat-accent, #ccff00) !important;
        transform: translate(-50%, -50%) rotate(0deg) scale(calc(var(--sat-scale, 1) * 1.04));
        z-index: 12;
        box-shadow: 5px 5px 0 var(--sat-accent, #ccff00), 0 0 24px var(--glow-color, rgba(204, 255, 0, 0.45)) !important;
        animation: topo-node-breathe 1.1s ease-in-out infinite;
      }
      [data-theme="dark"] .satellite-card.is-active {
        background: color-mix(in srgb, var(--sat-accent, #ccff00) 12%, var(--surface)) !important;
        color: var(--text) !important;
        border-color: var(--sat-accent, #ccff00) !important;
      }
      [data-theme="dark"] .satellite-card.is-active .pill-chip {
        background: var(--sat-accent, #ccff00) !important;
        color: #000000 !important;
        border-color: var(--sat-accent, #ccff00) !important;
      }
      .satellite-card.is-active .pill-chip {
        background: #0a0a0a !important;
        color: var(--sat-accent, #ccff00) !important;
        border-color: var(--sat-accent, #ccff00) !important;
      }
      .satellite-card.is-active .card-icon-box {
        border-color: #000000;
        background: #ffffff;
      }

      /* Last Used Route: Subtle amber border */
      .satellite-card.is-last {
        border-color: #fde047 !important;
        box-shadow: 3px 3px 0 var(--shadow-ink);
      }
      .satellite-card.is-last .pill-chip {
        border-color: #fde047;
      }

      .card-top-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-family: 'JetBrains Mono', monospace;
        font-size: 10px;
        opacity: 0.85;
        font-weight: 800;
      }

      .card-mid-row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 1px 0;
      }

      .card-icon-box {
        width: 22px;
        height: 22px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        background: var(--surface-2);
        border: 1px solid var(--border);
        overflow: hidden;
      }

      .card-provider-img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }

      .card-title {
        font-family: 'Space Grotesk', -apple-system, sans-serif;
        font-size: 0.85rem;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: -0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .card-bottom-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 0.15rem;
        font-family: 'JetBrains Mono', monospace;
      }

      .pill-chip {
        font-size: 0.8rem;
        font-weight: 800;
        padding: 0.1rem 0.35rem;
        border: 1px solid currentColor;
        background: rgba(0,0,0,0.04);
      }

      .lat-tag {
        font-size: 0.65rem;
        font-weight: 800;
      }

      .flow-packet-halo {
        opacity: 0.34;
        pointer-events: none;
      }
      [data-theme="dark"] .flow-packet-halo {
        opacity: 0.46;
      }
      .flow-packet {
        fill: var(--accent-lime);
        stroke: #0a0a0a;
        stroke-width: 1.6px;
        stroke-linejoin: round;
      }
      .flow-packet-core {
        fill: #ffffff;
        stroke: #0a0a0a;
        stroke-width: 0.8px;
      }

      @keyframes topo-node-breathe {
        0%, 100% { filter: drop-shadow(0 0 3px var(--glow-color, rgba(204, 255, 0, 0.45))); }
        50% { filter: drop-shadow(0 0 14px var(--glow-color, rgba(204, 255, 0, 0.85))); }
      }
      @keyframes topo-router-pulse {
        0%, 100% { filter: drop-shadow(0 0 3px var(--router-glow, rgba(204, 255, 0, 0.45))); }
        50% { filter: drop-shadow(0 0 16px var(--router-glow, rgba(204, 255, 0, 0.95))); }
      }
      .topo-router.is-powering .topo-router-core {
        animation: topo-router-pulse 0.9s ease-in-out infinite;
      }
      .topo-node.is-active .topo-node-chip {
        animation: topo-node-breathe 1.1s ease-in-out infinite;
      }
    </style>`;
