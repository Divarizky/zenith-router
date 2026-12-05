export const PROXY_RESPONSIVE_CSS = `      /* ==========================================================================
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
