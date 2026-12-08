export const comboStyles = `    <style>
      .combos-layout {
        display: flex;
        gap: 1.25rem;
        align-items: flex-start;
      }
      @media (max-width: 1080px) {
        .combos-layout {
          flex-direction: column;
        }
      }
      .combos-master-pane {
        flex: 0 0 clamp(240px, 26vw, 340px);
        width: clamp(240px, 26vw, 340px);
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      @media (max-width: 1080px) {
        .combos-master-pane {
          width: 100%;
          flex: 1 1 auto;
        }
        .combo-master-list { max-height: none; overflow-y: visible; padding-right: 0; }
      }
      .combos-detail-pane {
        flex: 1;
        min-width: 0;
      }
      .combos-master-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
      }
      .combos-section-title {
        font-size: 0.95rem;
        font-weight: 800;
        margin: 0;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .combo-search-box {
        position: relative;
      }
      .combo-search-box input[type="search"] {
        width: 100%;
        box-sizing: border-box;
        padding: 0.45rem 0.65rem;
        font-size: 0.85rem;
        background: var(--surface);
        border: 2px solid var(--line);
        color: var(--text);
        box-shadow: 2px 2px 0 var(--shadow-ink);
      }
      .combo-search-box input[type="search"]:focus {
        outline: 3px solid var(--accent);
        outline-offset: 1px;
      }
      .combo-master-list {
        display: flex;
        flex-direction: column;
        gap: 0.55rem;
        max-height: calc(100vh - 240px);
        overflow-y: auto;
        padding-right: 3px;
      }
      .combo-item {
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
        padding: 0.75rem 0.85rem;
        background: var(--surface);
        border: 2px solid var(--line);
        box-shadow: 2px 2px 0 var(--shadow-ink);
        text-decoration: none;
        color: var(--text);
        cursor: pointer;
        transition: transform 0.1s ease, box-shadow 0.1s ease, background 0.1s ease;
        position: relative;
      }
      .combo-item:hover {
        background: var(--surface-2);
        transform: translate(-1px, -1px);
        box-shadow: var(--hard-sm);
      }
      .combo-item.active {
        background: var(--surface-2);
        border: 2px solid var(--line);
        border-left: 6px solid var(--accent-lime);
        box-shadow: 3px 3px 0 var(--shadow-ink);
        transform: translate(-1px, -1px);
      }
      [data-theme="dark"] .combo-item.active {
        border-left-color: var(--accent-lime);
      }
      .combo-item-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
      }
      .combo-item-title-wrap {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        min-width: 0;
        flex: 1;
      }
      .combo-item-name {
        font-size: 0.9rem;
        font-weight: 700;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        min-width: 0;
        flex: 1;
      }
      .combo-zenith-badge {
        background: var(--accent-lime);
        color: #0a0a0a;
        font-size: 0.65rem;
        font-weight: 800;
        padding: 0.1rem 0.35rem;
        border: 1.5px solid var(--line);
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        flex-shrink: 0;
      }
      .combo-item-meta {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        font-size: var(--text-xs);
        color: var(--text-muted);
        min-width: 0;
      }
      .combo-item-dot {
        opacity: 0.5;
        flex-shrink: 0;
      }
      .combo-item-priority {
        display: flex;
        align-items: center;
        gap: 0.35rem;
        font-size: var(--text-xs);
        color: var(--text-subtle);
        margin-top: 0.15rem;
        overflow: hidden;
        min-width: 0;
        width: 100%;
      }
      .combo-p1-label {
        font-weight: 700;
        color: var(--text-muted);
        flex-shrink: 0;
      }
      .combo-p1-name {
        font-size: 0.78rem;
        color: var(--text);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        background: var(--surface);
        padding: 0.1rem 0.3rem;
        border: 1px solid var(--border-subtle);
        min-width: 0;
        flex: 1;
        display: inline-block;
      }
      .pill-xs {
        font-size: 0.7rem;
        padding: 0.1rem 0.45rem;
        line-height: 1.2;
        flex-shrink: 0;
      }
      .combo-detail-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        flex-wrap: wrap;
        border-bottom: 2px solid var(--line);
        padding-bottom: 0.85rem;
        margin-bottom: 0.85rem;
      }
      .combo-detail-title-group {
        display: flex;
        align-items: center;
        gap: 0.6rem;
        flex-wrap: wrap;
      }
      .combo-detail-title-group h3 {
        font-size: 1.25rem;
        font-weight: 800;
        margin: 0;
        word-break: break-word;
      }
      .combo-client-box {
        display: inline-flex;
        align-items: center;
        gap: 0.6rem;
        background: var(--surface-2);
        border: 2px solid var(--line);
        box-shadow: 2px 2px 0 var(--shadow-ink);
        padding: 0.35rem 0.65rem;
        max-width: 100%;
        box-sizing: border-box;
      }
      .combo-client-box code {
        font-family: var(--font-mono);
        font-size: 0.85rem;
        font-weight: 600;
        color: var(--text);
        user-select: all;
        overflow-wrap: anywhere;
      }
      .btn-copy-combo {
        padding: 0.2rem 0.55rem;
        font-size: 0.75rem;
        font-weight: 700;
        border: 1.5px solid var(--line);
        background: var(--surface);
        cursor: pointer;
        transition: background 0.15s ease;
      }
      .btn-copy-combo.btn-copied {
        background: var(--accent-lime);
        color: #0a0a0a;
        border-color: var(--line);
      }
      .combo-chain-search-wrap {
        margin-bottom: 0.5rem;
      }
      .combo-chain-search {
        width: 100%;
        box-sizing: border-box;
        padding: 0.45rem 0.65rem;
        font-size: 0.85rem;
        background: var(--surface);
        border: 2px solid var(--line);
        color: var(--text);
        box-shadow: 2px 2px 0 var(--shadow-ink);
      }
      .combo-chain-search:focus {
        outline: 3px solid var(--accent);
        outline-offset: 1px;
      }
      .combo-chain-matrix {
        max-height: 450px;
        overflow-y: auto;
        overflow-x: hidden;
        border: 2px solid var(--line);
        box-shadow: 2px 2px 0 var(--shadow-ink);
        background: var(--surface-2);
        padding: 0.45rem;
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
      }
      .combo-member {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        background: var(--surface);
        border: 1.5px solid var(--line);
        padding: 0.35rem 0.6rem;
        transition: background 0.1s ease;
      }
      .combo-member:hover {
        background: var(--surface-2);
      }
      .combo-order {
        font-family: var(--font-mono);
        font-size: 0.75rem;
        font-weight: 800;
        color: var(--text-muted);
        min-width: 2.2em;
        flex-shrink: 0;
      }
      .combo-member code {
        flex: 1;
        min-width: 0;
        font-size: 0.84rem;
        overflow-wrap: anywhere;
      }
      .combo-row-actions {
        display: flex;
        align-items: center;
        gap: 0.25rem;
        flex-shrink: 0;
      }
      .combo-row-actions form {
        display: inline-flex;
        margin: 0;
      }
      #model-picker-modal {
        z-index: 1050;
      }
      .btn-xs {
        padding: 0.15rem 0.4rem;
        min-height: auto;
        font-size: 0.8rem;
        line-height: 1.1;
      }
      .btn-remove {
        color: var(--danger);
        font-weight: bold;
      }
      .btn-remove:hover {
        background: rgba(239, 68, 68, 0.15);
        color: var(--danger);
      }
      .combo-card-actions { display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
      .combo-card-actions form { display: flex; gap: 0.35rem; }
      .combo-card-row { display: flex; align-items: flex-start; gap: 0.9rem; margin-top: 0.85rem; }
      .combo-card-label { flex: none; width: 6.5rem; padding-top: 0.3rem; font-size: var(--text-xs); font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-subtle); }
      .combo-card-value { flex: 1; min-width: 0; }
      .combo-card-details { margin-top: 0.9rem; padding-top: 0.6rem; border-top: 1px solid var(--border-subtle); }
      .combo-rename-form { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; flex-wrap: wrap; }
      .combo-rename-form input[type="text"] { flex: 1; min-width: 12rem; max-width: 20rem; }
      @media (max-width: 640px) {
        .combo-card-row { flex-direction: column; gap: 0.35rem; }
        .combo-card-label { width: auto; padding-top: 0; }
        .combo-rename-form input[type="text"] { max-width: 100%; width: 100%; }
      }
      @media (max-width: 900px) {
        input, select, textarea, .combo-search-box input[type="search"], .combo-chain-search { font-size: 16px; }
      }
      .combo-edit-chain { margin-top: 0.5rem; }
      .combo-chain-editor > .btn { margin-bottom: 0.4rem; }
      .combo-selected { list-style: none; margin: 0.5rem 0 0; padding: 0; display: flex; flex-direction: column; gap: 0.35rem; }
      .combo-selected li { display: flex; align-items: center; gap: 0.5rem; border: 2px solid var(--text); border-radius: 0; padding: 0.35rem 0.55rem; font-size: 0.85rem; background: var(--surface-2); }
      .combo-selected li.cs-empty { border: none; padding: 0.2rem 0; color: var(--text-subtle); background: transparent; }
      .combo-selected .cs-order { color: var(--text-muted); font-size: var(--text-xs); font-weight: 800; min-width: 1.4em; text-align: center; }
      .combo-selected code { font-size: 0.82rem; flex: 1; min-width: 0; overflow-wrap: anywhere; }
      .combo-selected-actions { display: flex; gap: 0.2rem; flex: none; }
      .combo-selected-actions .btn-ghost { padding: 0.15rem 0.4rem; min-height: auto; line-height: 1.1; font-size: 0.85rem; }
      .combo-picker { max-width: 640px; }
      .combo-picker input[type="search"] { width: 100%; box-sizing: border-box; }
      .combo-picker-list { margin-top: 0.75rem; max-height: 420px; overflow-y: auto; }
      .picker-group-head { position: sticky; top: 0; z-index: 1; background: var(--surface); display: flex; align-items: center; gap: 0.4rem; padding: 0.45rem 0; border-bottom: 2px solid var(--border-subtle); font-size: 0.8rem; font-weight: 800; color: var(--text-subtle); }
      .picker-group-head img { width: 14px; height: 14px; }
      .picker-row { display: flex; align-items: center; gap: 0.5rem; width: 100%; padding: 0.4rem 0.5rem; border: 2px solid transparent; background: none; color: var(--text); text-align: left; font-size: 0.85rem; cursor: pointer; border-radius: 0; }
      .picker-row:hover { background: var(--surface-2); border-color: var(--text); }
      .picker-check { width: 1em; text-align: center; color: var(--text-subtle); }
      .picker-caps { margin-left: auto; display: flex; gap: 0.5rem; font-size: var(--text-xs); color: var(--text-subtle); flex-shrink: 0; }
    </style>`;
