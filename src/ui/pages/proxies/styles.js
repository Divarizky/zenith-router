export const PROXIES_CSS = `
      /* ==========================================================================
         Editorial Hyper-Type (Poster Neobrutalism) - Zenith Proxy Pool
         ========================================================================== */

      .proxy-editorial-hero {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 1.5rem;
        flex-wrap: wrap;
        gap: 1rem 1.25rem;
        padding-bottom: 1.15rem;
        border-bottom: var(--bw-thick) solid var(--border);
      }
      .proxy-hero-meta {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.5rem;
        min-width: 0;
        flex: 1 1 320px;
      }
      .proxy-hero-tag {
        display: inline-block;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.72rem;
        font-weight: 900;
        letter-spacing: 0.08em;
        color: var(--text); /* BUKAN biru! */
        background: var(--surface-2);
        border: 1.5px solid var(--border);
        padding: 0.15rem 0.5rem;
        margin: 0;
        box-shadow: 1px 1px 0 var(--shadow-ink);
      }
      .proxy-hero-subtitle {
        font-size: 0.92rem;
        color: var(--text-muted);
        max-width: 680px;
        line-height: 1.5;
        margin: 0;
      }
      .proxy-hero-actions {
        display: flex;
        gap: 0.65rem;
        align-items: center;
        flex-wrap: wrap;
        flex-shrink: 0;
      }

      /* Command Bar (Bulk Actions & Stats) */
      .proxy-editorial-command-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        flex-wrap: wrap;
        padding: 0.85rem 1.15rem;
        background: var(--surface);
        border: var(--bw-thick) solid #000000;
        box-shadow: 4px 4px 0 #000000;
        margin-bottom: 1.75rem;
      }
      .proxy-command-bar-left {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        flex-wrap: wrap;
      }
      .proxy-select-all-box {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        padding-right: 0.85rem;
        border-right: 2px solid var(--border-subtle);
      }
      .proxy-select-all-label {
        font-size: 0.82rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: var(--text);
        cursor: pointer;
        user-select: none;
        margin-left: 0.35rem;
      }

      /* Custom Neobrutalist Checkbox Styling */
      .proxy-checkbox,
      input[type="checkbox"].proxy-checkbox {
        -webkit-appearance: none !important;
        appearance: none !important;
        margin: 0 !important;
        width: 18px !important;
        height: 18px !important;
        min-width: 18px !important;
        min-height: 18px !important;
        border: 2px solid #000000 !important;
        background-color: #ffffff !important;
        padding: 0 !important;
        border-radius: 0 !important;
        cursor: pointer !important;
        display: inline-grid !important;
        place-content: center !important;
        box-shadow: 1px 1px 0 #000000 !important;
        vertical-align: middle !important;
        outline: none !important;
      }
      .proxy-checkbox:focus,
      input[type="checkbox"].proxy-checkbox:focus {
        outline: none !important;
        box-shadow: 2px 2px 0 #000000 !important;
        border-color: #000000 !important;
      }
      .proxy-checkbox::before,
      input[type="checkbox"].proxy-checkbox::before {
        content: "" !important;
        width: 10px !important;
        height: 10px !important;
        transform: scale(0) !important;
        transition: transform 0.08s ease-in-out !important;
        background-color: #000000 !important;
      }
      .proxy-checkbox:checked::before,
      input[type="checkbox"].proxy-checkbox:checked::before {
        transform: scale(1) !important;
      }
      .proxy-checkbox:indeterminate::before,
      input[type="checkbox"].proxy-checkbox:indeterminate::before {
        transform: scale(1) !important;
        width: 10px !important;
        height: 3px !important;
        background-color: #000000 !important;
      }
      .proxy-stats-pills {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        flex-wrap: wrap;
      }
      .pill-bold {
        font-weight: 800;
        border: 1.5px solid var(--border);
        box-shadow: 1.5px 1.5px 0 var(--shadow-ink);
      }
      .proxy-bulk-actions-form {
        display: inline-flex;
        gap: 0.5rem;
        align-items: center;
        flex-wrap: wrap;
        margin: 0;
      }

      /* Editorial Proxy Grid */
      .proxy-grid-editorial {
        display: grid;
        grid-template-columns: 1fr;
        gap: 1.25rem;
        margin-bottom: 2rem;
      }
      @media (min-width: 860px) {
        .proxy-grid-editorial {
          grid-template-columns: repeat(auto-fill, minmax(420px, 1fr));
        }
      }

      /* Editorial Proxy Card */
      .proxy-card-editorial {
        background: #ffffff;
        border: 2px solid #000000;
        box-shadow: 4px 4px 0 #000000;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: stretch !important;
        width: 100% !important;
        box-sizing: border-box !important;
        padding: 0 !important;
        position: relative;
        transition: transform 0.12s ease, box-shadow 0.12s ease;
      }
      .proxy-card-editorial:hover {
        transform: translate(-2px, -2px);
        box-shadow: 6px 6px 0 #000000;
      }

      /* Card Header */
      .proxy-card-header {
        width: 100% !important;
        box-sizing: border-box !important;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.65rem;
        flex-wrap: wrap;
        padding: 0.65rem 0.95rem;
        background: var(--surface-2);
        border-bottom: 2px solid #000000;
      }
      .proxy-card-header-left {
        display: inline-flex;
        align-items: center;
        gap: 0.6rem;
      }
      .proxy-card-header-right {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      .proxy-serial-badge {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.85rem;
        font-weight: 900;
        letter-spacing: -0.02em;
        padding: 0.12rem 0.45rem;
        background: #ffffff;
        border: 1.5px solid #000000;
        box-shadow: 1.5px 1.5px 0 #000000;
        color: #000000;
        line-height: 1.2;
      }

      /* Card Body */
      .proxy-card-body {
        width: 100% !important;
        box-sizing: border-box !important;
        flex: 1 1 auto;
        padding: 1rem 1rem 0.95rem;
        display: flex;
        flex-direction: column;
      }
      .proxy-title-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.65rem;
        flex-wrap: wrap;
        margin-bottom: 0.65rem;
      }
      .proxy-name {
        font-size: 1.2rem;
        font-weight: 900;
        letter-spacing: -0.02em;
        text-transform: uppercase;
        color: var(--text);
        line-height: 1.25;
        word-break: break-word;
      }
      .proxy-mode-badges {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        flex-wrap: wrap;
      }
      .proxy-mode-badges .pill {
        font-size: 0.72rem;
        padding: 0.12rem 0.45rem;
        font-weight: 800;
        border: 1.5px solid var(--border);
        box-shadow: 1px 1px 0 var(--shadow-ink);
      }

      /* Endpoint Box */
      .proxy-endpoint-container {
        display: flex;
        align-items: stretch;
        background: var(--surface-2);
        border: 1.5px solid var(--border-subtle);
        margin-bottom: 0.85rem;
        overflow: hidden;
      }
      .proxy-endpoint-proto {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0.35rem 0.65rem;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.72rem;
        font-weight: 900;
        background: var(--surface-3);
        color: var(--text-muted);
        border-right: 1.5px solid var(--border-subtle);
        letter-spacing: 0.06em;
        user-select: none;
      }
      .proxy-endpoint-address {
        padding: 0.45rem 0.75rem;
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        align-items: center;
      }
      .proxy-endpoint-address code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.82rem;
        font-weight: 700;
        color: var(--text);
        word-break: break-all;
        background: transparent;
        padding: 0;
        border: none;
      }

      /* Telemetry Ledger Bar (Horizontal Strip) */
      .proxy-telemetry-ledger {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 0.85rem;
        background: var(--surface-2);
        border: 1.5px solid var(--border-subtle);
        padding: 0.65rem 0.85rem;
        margin-bottom: 0.85rem;
      }
      @media (max-width: 580px) {
        .proxy-telemetry-ledger {
          grid-template-columns: 1fr;
          gap: 0.55rem;
        }
      }
      .proxy-ledger-cell {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .proxy-ledger-label {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.68rem;
        font-weight: 900;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-subtle);
        margin-bottom: 0.3rem;
      }
      .proxy-ledger-val {
        font-size: var(--text-xs);
        line-height: 1.45;
        color: var(--text-muted);
      }
      .proxy-ledger-val code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.8rem;
        font-weight: 700;
        color: var(--text);
        background: var(--surface-3);
        padding: 0.12rem 0.35rem;
        border: 1px solid var(--border-subtle);
      }
      .proxy-ledger-val .pill {
        vertical-align: middle;
        font-size: 0.68rem;
        padding: 0.05rem 0.35rem;
      }

      /* Bound Accounts Section */
      .proxy-bound-section {
        display: flex;
        flex-direction: column;
        gap: 0.45rem;
        margin-top: auto;
        padding-top: 0.75rem;
        border-top: 1px solid var(--border-subtle);
      }
      .proxy-bound-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        flex-wrap: wrap;
        margin-bottom: 0.15rem;
      }
      .proxy-bound-title-wrap {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
      }
      .proxy-micro-label {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.68rem;
        font-weight: 900;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-subtle);
      }
      .proxy-bound-chips-wrap {
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
      }
      .proxy-sticker-chip {
        display: inline-flex;
        align-items: center;
        gap: 0.28rem;
        padding: 0.2rem 0.5rem;
        font-size: 0.72rem;
        background: #ffffff;
        border: 1.5px solid #000000;
        box-shadow: 2px 2px 0 #000000;
        color: #000000;
        line-height: 1.25;
      }
      .proxy-sticker-provider {
        font-weight: 800;
        color: #2563eb;
        text-transform: uppercase;
        font-size: 0.68rem;
        letter-spacing: 0.02em;
      }
      .proxy-sticker-name {
        font-weight: 600;
        max-width: 140px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .proxy-sticker-more {
        display: inline-flex;
        align-items: center;
        padding: 0.18rem 0.45rem;
        font-size: 0.7rem;
        font-weight: 800;
        background: var(--surface-3);
        border: 1.5px dashed var(--border-subtle);
        color: var(--text-subtle);
      }
      .proxy-bound-empty {
        font-size: 0.75rem;
        color: var(--text-subtle);
        display: flex;
        align-items: center;
        gap: 0.35rem;
      }
      .proxy-bound-empty-dash {
        font-weight: 900;
        color: var(--border-subtle);
      }

      /* Card Footer */
      .proxy-card-footer {
        width: 100% !important;
        box-sizing: border-box !important;
        margin-top: auto !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        padding: 0.65rem 0.95rem !important;
        background: var(--surface-2) !important;
        border-top: 2px solid #000000 !important;
        gap: 0.75rem !important;
        flex-wrap: wrap !important;
      }
      .proxy-actions-left {
        display: inline-flex !important;
        align-items: center !important;
        gap: 0.5rem !important;
      }
      .proxy-actions-right {
        display: inline-flex !important;
        align-items: center !important;
        gap: 0.45rem !important;
      }
      .proxy-card-footer .btn {
        border: 2px solid #000000 !important;
        box-shadow: 2px 2px 0 #000000 !important;
        font-weight: 800 !important;
        font-size: var(--text-xs) !important;
        background: #ffffff !important;
        color: var(--text) !important;
      }
      .proxy-card-footer .btn:hover {
        transform: translate(-1px, -1px);
        box-shadow: 3px 3px 0 #000000 !important;
        background: var(--surface-2) !important;
        color: var(--text) !important;
      }
      .proxy-card-footer .btn.btn-danger {
        background: var(--danger) !important;
        color: #ffffff !important;
        border: 2px solid #000000 !important;
      }
      .proxy-card-footer .btn.btn-danger:hover {
        background: var(--danger-hover) !important;
        color: #ffffff !important;
      }

      /* Rotasi Provider Publik Panel */
      .editorial-rotation-panel {
        background: var(--surface);
        border: var(--bw-thick) solid #000000;
        box-shadow: 4px 4px 0 #000000;
        margin-top: 2.25rem;
        margin-bottom: 2rem;
      }
      .editorial-panel-header {
        padding: 1.1rem 1.25rem 0.95rem;
        border-bottom: 2px solid #000000;
        background: var(--surface-2);
      }
      .editorial-tag-strip {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.78rem;
        font-weight: 900;
        letter-spacing: 0.08em;
        color: #09090b;
        margin-bottom: 0.35rem;
        text-transform: uppercase;
      }
      .mesh-nodes-badge {
        display: inline-flex;
        align-items: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.8rem;
        font-weight: 900;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        white-space: nowrap;
        padding: 4px 10px;
        background: #6ee7b7;
        color: #000000;
        border: 2px solid #000000;
        box-shadow: 2px 2px 0 #000000;
        line-height: 1.25;
      }
      .editorial-panel-title-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 1rem;
        flex-wrap: wrap;
      }
      .editorial-panel-title {
        font-size: 1.15rem;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: -0.02em;
        margin: 0 0 0.3rem 0;
        color: var(--text);
      }
      .editorial-panel-desc {
        font-size: 0.85rem;
        color: var(--text-muted);
        line-height: 1.5;
        margin: 0;
        max-width: 720px;
      }
      .editorial-table-wrap {
        overflow-x: auto;
        overscroll-behavior: contain;
      }
      .editorial-table {
        width: 100%;
        border-collapse: collapse;
      }
      .editorial-table th {
        background: var(--surface-3);
        color: var(--text);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.75rem;
        font-weight: 900;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        padding: 0.75rem 1.25rem;
        border-bottom: 2px solid #000000;
        text-align: left;
      }
      .editorial-table td {
        padding: 0.85rem 1.25rem;
        border-bottom: 1px solid var(--border-subtle);
        vertical-align: middle;
      }
      .editorial-rotation-row:hover td {
        background: var(--bg-hover);
      }
      .editorial-table tr:last-child td {
        border-bottom: none;
      }
      .editorial-provider-cell {
        display: flex;
        align-items: baseline;
        gap: 0.5rem;
      }
      .editorial-provider-name {
        font-weight: 900;
        font-size: 0.95rem;
        color: var(--text);
      }
      .editorial-provider-id {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.75rem;
        color: var(--text-subtle);
      }
      .editorial-rotation-form {
        display: flex;
        gap: 0.5rem;
        align-items: center;
        margin: 0;
      }
      .editorial-select {
        min-width: 140px;
        font-size: 0.85rem;
        padding: 0.35rem 0.6rem;
        border: 2px solid #000000;
        background: #ffffff;
        color: #000000;
        font-weight: 700;
        box-shadow: 2px 2px 0 #000000;
      }

      /* ==========================================================================
         Dark Mode Specific Overrides (Obsidian Neo-Brutalism Palette)
         ========================================================================== */
      [data-theme="dark"] .proxy-hero-tag {
        color: #ccff00; /* Neon Lime, bukan biru */
        background: var(--surface-2);
        border-color: var(--border-subtle);
      }
      [data-theme="dark"] .proxy-checkbox,
      [data-theme="dark"] input[type="checkbox"].proxy-checkbox {
        border-color: #71717a !important;
        background-color: #1e2026 !important;
        box-shadow: 1px 1px 0 #000000 !important;
      }
      [data-theme="dark"] .proxy-checkbox:focus,
      [data-theme="dark"] input[type="checkbox"].proxy-checkbox:focus {
        box-shadow: 2px 2px 0 #ccff00 !important;
        border-color: #ccff00 !important;
      }
      [data-theme="dark"] .proxy-checkbox::before,
      [data-theme="dark"] input[type="checkbox"].proxy-checkbox::before {
        background-color: #ccff00 !important;
      }
      [data-theme="dark"] .proxy-card-editorial {
        background: var(--surface); /* #15161a */
        border: 2px solid var(--border); /* #71717a */
        box-shadow: 4px 4px 0 #000000;
      }
      [data-theme="dark"] .proxy-card-editorial:hover {
        border-color: var(--border);
        box-shadow: 6px 6px 0 #000000;
      }
      [data-theme="dark"] .proxy-card-header {
        background: var(--surface-2); /* #1e2026 */
        border-bottom: 2px solid var(--border-subtle); /* #383842 */
      }
      [data-theme="dark"] .proxy-serial-badge {
        background: var(--surface-3); /* #282a33 */
        border-color: var(--border);
        box-shadow: 1.5px 1.5px 0 #000000;
        color: #f4f4f6;
      }
      [data-theme="dark"] .proxy-endpoint-container {
        background: var(--surface-2); /* #1e2026 */
        border-color: var(--border-subtle); /* #383842 */
      }
      [data-theme="dark"] .proxy-telemetry-ledger {
        background: var(--surface-2); /* #1e2026 */
        border-color: var(--border-subtle); /* #383842 */
      }
      [data-theme="dark"] .proxy-bound-section {
        border-top-color: var(--border-subtle); /* #383842 */
      }
      [data-theme="dark"] .proxy-micro-label {
        color: #9a9aa6;
      }
      [data-theme="dark"] .proxy-sticker-chip {
        background: var(--surface-2); /* #1e2026 */
        border-color: var(--border); /* #71717a */
        box-shadow: 2px 2px 0 #000000;
        color: #f4f4f6;
      }
      [data-theme="dark"] .proxy-sticker-provider {
        color: #ccff00; /* Neon Lime accent */
      }
      [data-theme="dark"] .proxy-card-footer {
        background: var(--surface-2) !important; /* #1e2026 */
        border-top: 2px solid var(--border-subtle) !important; /* #383842 */
      }
      [data-theme="dark"] .proxy-card-footer .btn {
        border-color: var(--border) !important;
        color: #f4f4f6 !important;
        background: var(--surface-3) !important;
        box-shadow: 2px 2px 0 #000000 !important;
      }
      [data-theme="dark"] .proxy-card-footer .btn:hover {
        background: var(--surface-4, #333644) !important;
        color: #ffffff !important;
        box-shadow: 3px 3px 0 #000000 !important;
      }
      [data-theme="dark"] .proxy-card-footer .btn.btn-danger {
        background: var(--danger) !important;
        color: #ffffff !important;
        border-color: var(--border) !important;
      }
      [data-theme="dark"] .proxy-card-footer .btn.btn-danger:hover {
        background: var(--danger-hover) !important;
        color: #ffffff !important;
      }
      [data-theme="dark"] .proxy-editorial-command-bar {
        background: var(--surface); /* #15161a */
        border-color: var(--border); /* #71717a */
        box-shadow: 4px 4px 0 #000000;
      }
      [data-theme="dark"] .editorial-rotation-panel {
        background: var(--surface); /* #15161a */
        border-color: var(--border); /* #71717a */
        box-shadow: 4px 4px 0 #000000;
      }
      [data-theme="dark"] .editorial-panel-header {
        background: var(--surface-2); /* #1e2026 */
        border-bottom-color: var(--border-subtle); /* #383842 */
      }
      [data-theme="dark"] .editorial-tag-strip {
        color: #ccff00;
      }
      [data-theme="dark"] .mesh-nodes-badge {
        background: #ccff00;
        color: #000000;
        border: 2px solid #000000;
        box-shadow: 2px 2px 0 #000000;
      }
      [data-theme="dark"] .editorial-table th {
        background: var(--surface-3); /* #282a33 */
        border-bottom-color: var(--border-subtle); /* #383842 */
        color: #f4f4f6;
      }
      [data-theme="dark"] .editorial-table td {
        border-bottom-color: var(--border-subtle); /* #383842 */
      }
      [data-theme="dark"] .editorial-select {
        background: var(--surface-2); /* #1e2026 */
        border-color: var(--border); /* #71717a */
        color: #f4f4f6;
        box-shadow: 2px 2px 0 #000000;
      }
      [data-theme="dark"] .pill-success {
        background: #34d399; /* Emerald */
        color: #0a0a0a;
        border-color: var(--border);
      }
      [data-theme="dark"] .pill-warning {
        background: #fbbf24; /* Amber */
        color: #0a0a0a;
        border-color: var(--border);
      }
      [data-theme="dark"] .pill-accent {
        background: #ccff00; /* Neon Lime */
        color: #0a0a0a;
        border-color: var(--border);
      }
      [data-theme="dark"] .pill-info {
        background: #38bdf8; /* Cyber Blue */
        color: #0a0a0a;
        border-color: var(--border);
      }
`;
