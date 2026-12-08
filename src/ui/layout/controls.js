export const LAYOUT_COMPONENT_CSS = `    /* ===== Kartu & grid ===== */
    .card { background: var(--surface); border: var(--bw) solid var(--line); border-radius: var(--radius-lg); padding: var(--space-4); margin-bottom: var(--space-5); box-shadow: var(--hard); }
    .card h3 { font-size: 0.95rem; font-weight: 800; margin-bottom: 0.5rem; text-transform: uppercase; letter-spacing: 0.04em; }
    .card .hint { color: var(--text-muted); font-size: var(--text-sm); line-height: var(--leading); }
    .card-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin-bottom: 0.75rem; flex-wrap: wrap; }
    .card-head h3 { margin-bottom: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 1rem; margin-bottom: 1.25rem; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); gap: 1rem; }
    .section { margin-bottom: var(--space-5); }
    .section-head { margin-bottom: 0.75rem; }
    .section-head h3 { font-size: 1rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; }
    .section-head .hint { color: var(--text-muted); font-size: var(--text-sm); line-height: var(--leading); }
    .section-head h3 svg { vertical-align: -2px; color: var(--text-muted); margin-right: 0.3rem; }
    .empty { text-align: center; padding: 2.5rem 1rem; color: var(--text-muted); }
    .empty .big { font-size: 1rem; color: var(--text); margin-bottom: 0.25rem; font-weight: 800; }
    .banner { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem; padding: 0.7rem 0.9rem; border-radius: var(--radius); border: var(--bw) solid var(--line); border-left-width: 6px; font-size: 0.85rem; margin-bottom: 1.25rem; background: var(--surface); color: var(--text); box-shadow: var(--hard-sm); }
    .banner-warning { border-left-color: var(--warning); }
    .banner strong { font-weight: 800; }
    .notice { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem; padding: 0.65rem 0.9rem; border-radius: var(--radius); font-size: 0.85rem; margin-bottom: 1.25rem; border: var(--bw) solid var(--line); background: var(--surface); color: var(--text); box-shadow: var(--hard-sm); }
    .notice-ok { border-left: 6px solid var(--success); }
    .notice-error { border-left: 6px solid var(--danger); }
    .notice-close { background: none; border: none; color: inherit; font-size: 1.15rem; line-height: 1; cursor: pointer; padding: 0 0.25rem; opacity: 0.7; }
    .notice-close:hover { opacity: 1; }
    .bulk-bar { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; padding: 0.65rem 0.9rem; border-radius: var(--radius); background: var(--surface); border: var(--bw) solid var(--line); margin-bottom: 1rem; box-shadow: var(--hard-sm); }

    /* ===== Provider & combo ===== */
    .provider-card {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      border: 2px solid #000000;
      border-radius: 0px;
      box-shadow: 4px 4px 0 #000000;
      background: var(--surface);
      color: inherit;
      text-decoration: none;
      padding: 0;
      overflow: hidden;
      margin-bottom: 0;
      transition: background 0.12s, border-color 0.12s, transform 0.12s, box-shadow 0.12s;
    }
    .provider-card:hover {
      border-color: #000000;
      background: var(--surface);
      transform: translate(-2px, -2px);
      box-shadow: 6px 6px 0 #000000;
    }
    .provider-card.is-active {
      border: 2px solid #09090b;
      box-shadow: inset 3px 0 0 #047857, 4px 4px 0 #09090b;
    }
    .provider-card.is-active:hover {
      border-color: #09090b;
      box-shadow: inset 3px 0 0 #047857, 6px 6px 0 #09090b;
    }
    [data-theme="dark"] .provider-card {
      border: 2px solid var(--border);
      box-shadow: 4px 4px 0 var(--shadow-ink);
    }
    [data-theme="dark"] .provider-card:hover {
      border-color: var(--border);
      box-shadow: 6px 6px 0 var(--shadow-ink);
    }
    [data-theme="dark"] .provider-card.is-active {
      border-color: #6ee7b7;
      box-shadow: 0 0 0 1px rgba(110,231,183,.35), 0 0 16px rgba(110,231,183,.2), 4px 4px 0 var(--shadow-ink);
    }
    [data-theme="dark"] .provider-card.is-active:hover {
      border-color: #6ee7b7;
      box-shadow: 0 0 0 1px rgba(110,231,183,.45), 0 0 20px rgba(110,231,183,.3), 6px 6px 0 var(--shadow-ink);
    }

    /* Rack Cartridge: 1. Header Strip */
    .provider-card-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 7px 14px;
      background: var(--surface-2);
      border-bottom: 2px solid var(--border);
    }
    .provider-strip-left {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .provider-status-led {
      width: 8px;
      height: 8px;
      min-width: 8px;
      flex-shrink: 0;
      border: 1.5px solid #09090b;
      border-radius: 0;
      display: inline-block;
    }
    .provider-status-led.is-online {
      background: #6ee7b7;
      box-shadow: 0 0 6px rgba(110, 231, 183, 0.7);
    }
    .provider-status-led.is-standby {
      background: var(--surface-3);
    }
    .provider-strip-meta {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      font-weight: 800;
      line-height: 1.2;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .provider-strip-meta code {
      font-family: inherit;
      font-size: inherit;
      font-weight: inherit;
      background: transparent;
      padding: 0;
      border: none;
      color: inherit;
    }
    .provider-strip-right {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
    }
    .provider-model-count {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      font-weight: 800;
      color: var(--text-muted);
      white-space: nowrap;
      text-transform: uppercase;
    }

    /* Rack Cartridge: 2. Body */
    .provider-card-body {
      padding: 14px;
      display: flex;
      align-items: flex-start;
      gap: 12px;
      flex: 1 1 auto;
      min-width: 0;
    }
    .provider-icon-box {
      width: 38px;
      height: 38px;
      min-width: 38px;
      flex-shrink: 0;
      border: 2px solid var(--border);
      border-radius: 0;
      background: var(--surface-2);
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .provider-icon-box .provider-icon {
      border: none;
      background: transparent;
    }
    .provider-body-content {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .provider-name {
      margin: 0;
      font-size: 0.95rem;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      overflow-wrap: break-word;
      color: var(--text);
      line-height: 1.25;
    }
    .provider-body-pills {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 2px;
    }

    /* Rack Cartridge: 3. Footer */
    .provider-card-foot {
      margin-top: auto;
      padding: 8px 14px;
      border-top: 1.5px dashed var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      font-weight: 800;
      letter-spacing: 0.05em;
      white-space: nowrap;
    }
    .provider-slot-tag {
      color: var(--text-muted);
    }
    .provider-action-label {
      text-transform: uppercase;
      font-weight: 900;
    }
    .provider-action-label.is-ready {
      color: var(--success-text);
    }
    .provider-action-label.is-pending {
      color: var(--text-muted);
    }

    /* Legacy compatibility classes for external references if any */
    .provider-card .satellite-label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: .5rem;
      color: var(--text-muted);
      font: 800 var(--text-xs)/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      letter-spacing: .06em;
      white-space: nowrap;
    }
    .provider-card .satellite-label span {
      white-space: nowrap;
    }
    .provider-card .provider-matrix-right { gap: .5rem; }
    .proxy-row.is-active { border-left: 4px solid var(--success-text); padding-left: .75rem; box-shadow: -4px 0 0 rgba(110,231,183,.22); }
    .provider-matrix-left {
      width: 90px;
      min-width: 90px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.45rem;
      padding: 0.85rem 0.5rem;
      border-right: 2px solid var(--border);
      background: var(--surface-2);
    }
    .provider-logo-box {
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .provider-prefix-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0.12rem 0.4rem;
      border: 1.5px solid #000000;
      border-radius: 0px;
      background: var(--surface);
      color: var(--text);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      font-weight: 800;
      line-height: 1.2;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .provider-prefix-badge code {
      font-family: inherit;
      font-size: inherit;
      font-weight: inherit;
      background: transparent;
      padding: 0;
      border: none;
      color: inherit;
    }
    .provider-matrix-right {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 0.6rem;
      padding: 0.75rem 0.85rem;
    }
    .provider-matrix-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .provider-matrix-head h3 {
      margin: 0;
      font-size: 0.95rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      overflow-wrap: break-word;
      color: var(--text);
    }
    .provider-matrix-meta {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.35rem 0.5rem;
    }
    .provider-card-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.4rem 0.75rem; margin-bottom: 0.35rem; }
    .provider-card-head h3 { margin-bottom: 0; }
    .provider-title { display: flex; align-items: center; gap: 0.65rem; flex: 1 1 12rem; min-width: 0; }
    .provider-text { min-width: 0; }
    .provider-title h3 { overflow-wrap: break-word; }
    .provider-card-head > .pill { flex-shrink: 0; margin-left: auto; }
    .provider-card .hint, .provider-card .hint code { overflow-wrap: anywhere; }
    .provider-icon { width: var(--pi, 32px); height: var(--pi, 32px); flex-shrink: 0; border-radius: 0px; display: flex; align-items: center; justify-content: center; overflow: hidden; background: var(--logo-tile); border: var(--bw) solid var(--line); }
    .provider-icon img { width: 100%; height: 100%; object-fit: contain; }
    .provider-icon-fb { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-size: calc(var(--pi, 32px) * 0.38); font-weight: 800; color: var(--text); }
    .cap-icons { display: inline-flex; align-items: center; gap: 0.3rem; margin-left: 0.45rem; vertical-align: middle; }
    .cap-icon { display: inline-flex; color: var(--text-muted); cursor: help; }
    .cap-icon:hover { color: var(--text); }
    .cap-icon.is-reasoning { color: var(--icon-reasoning); }
    .cap-icon.is-vision { color: var(--icon-vision); }
    .cap-icon svg { width: 15px; height: 15px; }
    .combo-member { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.3rem; }
    .combo-member code { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .combo-move { display: flex; gap: 0.15rem; flex: none; }
    .combo-move .btn { padding: 0.1rem 0.4rem; line-height: 1.1; }
    .combo-move .btn:disabled { opacity: 0.3; cursor: not-allowed; }
    .combo-order {
      flex: none; display: inline-flex; align-items: center; justify-content: center;
      width: 1.35rem; height: 1.35rem;
      background: var(--surface-2); color: var(--text-muted);
      border: var(--bw) solid var(--line);
      font-size: var(--text-xs); font-variant-numeric: tabular-nums;
    }

`;
