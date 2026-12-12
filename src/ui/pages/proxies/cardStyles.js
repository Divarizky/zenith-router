export const PROXY_CARD_CSS = `      /* Editorial Proxy Grid */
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
        min-width: 0;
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
        min-width: 0;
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
        min-width: 0;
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
        display: flex;
        align-items: center;
        gap: 0.35rem;
        flex-wrap: wrap;
        max-width: 100%;
        min-width: 0;
      }
      .proxy-mode-badges .pill {
        font-size: 0.72rem;
        padding: 0.12rem 0.45rem;
        font-weight: 800;
        border: 1.5px solid var(--border);
        box-shadow: 1px 1px 0 var(--shadow-ink);
        box-sizing: border-box;
        max-width: 100%;
        flex-shrink: 1;
        white-space: normal;
        overflow-wrap: anywhere;
        word-break: break-word;
        text-align: left;
        line-height: 1.35;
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

`;
