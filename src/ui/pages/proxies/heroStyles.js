export const PROXY_HERO_CSS = `      /* ==========================================================================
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
        flex: 1 1 min(100%, 320px);
        max-width: 100%;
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

`;
