export const PROXY_ROTATION_CSS = `      /* Bound Accounts Section */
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
        -webkit-overflow-scrolling: touch;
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
        flex-wrap: wrap;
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
      @media (max-width: 900px) {
        .editorial-rotation-form .editorial-select { min-width: 0; max-width: 100%; }
      }

`;
