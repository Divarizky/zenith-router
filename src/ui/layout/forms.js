export const LAYOUT_FORM_CSS = `    /* ===== Tombol ===== */
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 0.35rem;
      padding: var(--btn-pad-y) var(--btn-pad-x);
      border-radius: var(--radius);
      border: var(--bw) solid var(--line);
      background: var(--surface-2); color: var(--text);
      font-family: inherit;
      font-size: 0.85rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em;
      cursor: pointer; text-decoration: none;
      box-shadow: var(--hard-sm);
      transition: transform 0.08s, box-shadow 0.08s, background 0.12s, color 0.12s, border-color 0.12s;
    }
    .btn:hover { background: var(--surface-3); transform: translate(-2px, -2px); box-shadow: var(--hard); }
    .btn:active { transform: translate(1px, 1px); box-shadow: none; }
    /* Tombol utama: electric blue dengan teks putih agar kontras tinggi */
    .btn-primary { background: var(--accent); color: #ffffff; border-color: var(--line); }
    .btn-primary:hover { background: var(--accent-hover); color: #ffffff; }
    .btn-lime, .btn.btn-lime {
      background: var(--accent-lime, #ccff00);
      color: #09090b;
      border-color: #09090b;
    }
    .btn-lime:hover, .btn.btn-lime:hover {
      background: var(--accent-lime-hover, #bbf400);
      color: #09090b;
    }
    [data-theme="dark"] .btn-lime,
    [data-theme="dark"] .btn.btn-lime {
      background: var(--accent-lime, #ccff00);
      color: #09090b;
      border-color: #09090b;
    }
    [data-theme="dark"] .btn-lime:hover,
    [data-theme="dark"] .btn.btn-lime:hover {
      background: var(--accent-lime-hover, #bbf400);
      color: #09090b;
    }
    /* Tombol aksen pink untuk highlight */
    .btn-pink { background: var(--accent-pink); color: var(--text); border-color: var(--line); }
    .btn-pink:hover { background: var(--accent-pink-hover); }
    .btn-secondary { background: var(--surface-2); color: var(--text); border-color: var(--border); }
    .btn-secondary:hover { background: var(--surface-3); }
    /* Aksi berwarna neo-brutalism: tombol danger/hapus/keluar solid merah */
    .btn-success { background: var(--success); color: var(--text); border: var(--bw) solid var(--line); }
    .btn-success:hover { background: #34d399; }
    .btn-warning { background: var(--warning); color: var(--text); border: var(--bw) solid var(--line); }
    .btn-warning:hover { background: #facc15; }
    .btn-danger {
      background: var(--danger);
      color: var(--text);
      border: var(--bw) solid var(--line);
      box-shadow: var(--hard-sm);
    }
    .btn-danger:hover {
      background: var(--danger-hover);
      color: #ffffff;
      transform: translate(-2px, -2px);
      box-shadow: var(--hard);
    }
    .btn-sm { padding: 0.4rem 0.8rem; font-size: var(--text-xs); }
    .btn-icon { display: inline-flex; align-items: center; justify-content: center; padding: 0.3rem; min-width: 1.9rem; min-height: 1.9rem; line-height: 1; }
    .btn-icon svg { flex-shrink: 0; }
    .btn:disabled { opacity: 0.4; cursor: not-allowed; transform: none; box-shadow: none; }
    .btn-row { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
    .btn-ghost { padding: 0.25rem 0.6rem; border-radius: var(--radius); border: var(--bw) solid var(--border); background: transparent; color: var(--text-muted); font-size: var(--text-xs); font-weight: 700; }
    .btn-ghost:hover { background: var(--surface-2); color: var(--text); border-color: var(--line); }
    .key-link { color: var(--link); text-decoration: underline; font-weight: 700; }
    .key-link:hover { color: var(--link-hover); }
    td.actions { text-align: right; vertical-align: middle; white-space: nowrap; }
    td.actions form { margin: 0; display: inline-flex; vertical-align: middle; margin-left: 0.4rem; }
    td.actions form:first-child { margin-left: 0; }

    /* Stepper prioritas akun (seamless segmented control) */
    .priority-stepper {
      display: inline-flex;
      align-items: stretch;
      border: var(--bw) solid var(--line);
      border-radius: var(--radius);
      background: var(--surface);
      box-shadow: var(--hard-sm);
      overflow: hidden;
      height: 26px;
      vertical-align: middle;
    }
    .priority-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 26px;
      padding: 0 6px;
      background: var(--surface-2);
      color: var(--text);
      font-weight: 800;
      font-size: var(--text-xs);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      border-right: var(--bw) solid var(--line);
      user-select: none;
    }
    .priority-actions {
      display: inline-flex;
      margin: 0;
    }
    .priority-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 100%;
      padding: 0;
      border: none;
      background: transparent;
      color: var(--text);
      font-size: 0.8rem;
      font-weight: 800;
      line-height: 1;
      cursor: pointer;
      transition: background 0.1s, color 0.1s;
    }
    .priority-btn:first-child {
      border-right: 1px solid var(--border-subtle);
    }
    .priority-btn:hover:not(:disabled) {
      background: var(--accent);
      color: var(--text);
    }
    .priority-btn:disabled {
      opacity: 0.25;
      color: var(--text-subtle);
      cursor: not-allowed;
      background: var(--surface-2);
    }
    th.select-cell, td.select-cell { width: 2.25rem; padding-right: 0; }
    .select-cell input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--accent); cursor: pointer; vertical-align: middle; }
    table.select-mode-off th.select-cell, table.select-mode-off td.select-cell { display: none; }
    table.select-mode-on tr.model-row { cursor: pointer; }
    table.select-mode-on tr.model-row:hover { background: var(--bg-hover); }
    table.select-mode-on tr.model-row.is-checked { background: var(--accent-soft); }
    tr.muted td { color: var(--text-subtle); }
    .modal-actions { display: flex; gap: 0.5rem; justify-content: flex-end; margin-top: 1rem; flex-wrap: wrap; }
    .radio-row { display: flex; align-items: center; gap: 0.6rem; padding: 0.55rem 0.75rem; border: var(--bw) solid var(--line); border-radius: var(--radius); margin-bottom: 0.5rem; cursor: pointer; font-size: 0.88rem; color: var(--text-muted); }
    .radio-row:hover { background: var(--surface-2); color: var(--text); }
    .radio-row input { width: auto; accent-color: var(--accent); }
    .oauth-actions { display: flex; flex-direction: column; gap: 0.5rem; margin-bottom: 0.9rem; }
    .oauth-actions form .btn, .oauth-actions > .btn { width: 100%; text-align: center; }
    .oauth-actions .hint { margin-top: -0.2rem; }
    .oauth-status { border: var(--bw) solid var(--line); border-radius: var(--radius); padding: 0.8rem; margin-bottom: 0.9rem; font-size: 0.85rem; color: var(--text-muted); }
    .oauth-status p + p { margin-top: 0.4rem; }
    .oauth-status a { color: var(--text); }
    .oauth-status.error { border-color: var(--danger); color: var(--text); }
    .device-code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 1.4rem; letter-spacing: 0.15em; color: var(--text); text-align: center; margin: 0.5rem 0; user-select: all; }
    details.manual { border-top: var(--bw) solid var(--border-subtle); padding-top: 0.75rem; }
    details.manual summary { cursor: pointer; font-size: 0.82rem; color: var(--text-muted); margin-bottom: 0.75rem; }
    details.manual summary:hover { color: var(--text); }

    /* ===== Proxy ===== */
    .proxy-list { display: flex; flex-direction: column; }
    .proxy-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; padding: 0.85rem 0.25rem; border-bottom: var(--bw) solid var(--border-subtle); }
    .proxy-row:last-child { border-bottom: none; }
    .proxy-info { display: flex; align-items: flex-start; gap: 0.75rem; flex: 1; min-width: 0; }
    .proxy-main { flex: 1; min-width: 0; }
    .proxy-title-line { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.25rem; }
    .proxy-name { font-weight: 800; font-size: 0.92rem; color: var(--text); }
    .proxy-url-line { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.8rem; color: var(--text-muted); word-break: break-all; margin-bottom: 0.25rem; }
    .proxy-meta-line { font-size: var(--text-xs); color: var(--text-subtle); }
    .proxy-actions { display: flex; align-items: center; gap: 0.4rem; flex-shrink: 0; flex-wrap: wrap; }

    /* ===== Form ===== */
    .field { display: flex; flex-direction: column; gap: 0.3rem; margin-bottom: 0.9rem; }
    .field label { display: block; font-size: 0.8rem; color: var(--text); font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.3rem; }
    .field-label { font-size: var(--text-xs); color: var(--text-muted); }
    .field input { padding: 0.45rem 0.65rem; font-size: 0.85rem; }
    input, select, textarea { width: 100%; background: var(--surface); border: var(--bw) solid var(--line); color: var(--text); padding: 0.5rem 0.75rem; border-radius: var(--radius); font-size: 0.88rem; font-family: inherit; }
    input:focus, select:focus, textarea:focus { outline: 3px solid var(--focus-ring); outline-offset: 2px; border-color: var(--line); box-shadow: 3px 3px 0 var(--accent); }
    textarea { resize: vertical; min-height: 120px; line-height: 1.5; }
    .textarea-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.82rem; tab-size: 2; white-space: pre; overflow-x: auto; }
    select option { background: var(--surface); color: var(--text); }
    .input-select { width: auto; min-width: 140px; padding: 0.35rem 0.6rem; border-radius: var(--radius); background: var(--surface); color: var(--text); border: var(--bw) solid var(--line); font-size: 0.85rem; }
    .input-password-wrap { position: relative; display: flex; align-items: center; width: 100%; }
    .input-password-wrap input { width: 100%; padding-right: 2.2rem; }
    .btn-toggle-pw {
      position: absolute; right: 0.3rem; top: 50%; transform: translateY(-50%);
      background: transparent; border: var(--bw) solid transparent; padding: 0.25rem;
      color: var(--text-muted); cursor: pointer; border-radius: var(--radius);
      display: inline-flex; align-items: center; justify-content: center; line-height: 1;
      transition: color 0.12s, background 0.12s, border-color 0.12s;
    }
    .btn-toggle-pw:hover { color: var(--text); background: var(--surface-2); border-color: var(--line); }
    .btn-toggle-pw:focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 2px; }
    .btn-toggle-pw .icon-eye-off { display: none; }
    .btn-toggle-pw.is-visible .icon-eye { display: none; }
    .btn-toggle-pw.is-visible .icon-eye-off { display: inline-flex; }
    code { background: var(--surface-2); padding: 0.15rem 0.4rem; border-radius: var(--radius); border: var(--bw) solid var(--border); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.82rem; color: var(--text); }
    kbd { background: var(--surface-2); border: var(--bw) solid var(--border); border-bottom-width: var(--bw-thick); border-radius: var(--radius); padding: 0.05rem 0.35rem; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.8rem; color: var(--text); }

    /* ===== Tabel ===== */
    table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); border: var(--bw) solid var(--line); background: var(--surface); }
    .card:has(> table) { overflow-x: auto; -webkit-overflow-scrolling: touch; }
    .card:has(table) { overflow-x: auto; -webkit-overflow-scrolling: touch; }
    .table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; margin-bottom: 1rem; }
    th, td { padding: var(--space-2) var(--space-3); line-height: var(--leading); text-align: left; vertical-align: middle; border-bottom: var(--bw) solid var(--border-subtle); }
    /* Header tabel: permukaan sedikit lebih gelap dari badan tabel, teks mengikuti tema. */
    th { color: var(--text); background: var(--surface-3); font-weight: 800; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.07em; border-bottom: var(--bw) solid var(--line); }
    tbody tr { transition: background 0.12s; }
    tbody tr:hover { background: var(--surface-2); }
    tr:last-child td { border-bottom: none; }

    /* ===== Accounts Table ===== */
    .accounts-table td { word-break: break-word; }
    .accounts-table .account-proxy-form {
      display: flex;
      gap: 0.35rem;
      margin-top: 0.35rem;
      flex-wrap: wrap;
      align-items: center;
    }
    .accounts-table .account-proxy-form select {
      width: auto;
      max-width: 130px;
      padding: 0.25rem 0.5rem;
      font-size: 0.8rem;
      height: 28px;
    }
    .accounts-table .account-proxy-form input[type="text"] {
      width: auto;
      min-width: 7rem;
      max-width: 140px;
      padding: 0.25rem 0.5rem;
      font-size: 0.8rem;
      height: 28px;
    }
    .accounts-table .account-proxy-form .btn {
      height: 28px;
      padding: 0.2rem 0.6rem;
      display: inline-flex;
      align-items: center;
    }
    .accounts-table td.actions {
      white-space: normal;
      text-align: right;
    }
    .accounts-table td.actions form {
      margin: 0.15rem 0 0.15rem 0.35rem;
      vertical-align: middle;
    }
    .accounts-table td.actions form:first-child {
      margin-left: 0;
    }
    .accounts-table .account-session-form {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .accounts-table .account-session-form input {
      width: 7.5rem;
      max-width: 9rem;
      padding: 0.25rem 0.5rem;
      font-size: 0.8rem;
      height: 28px;
    }
    .accounts-table .account-session-form .btn,
    .accounts-table td.actions .btn {
      height: 28px;
      padding: 0.2rem 0.6rem;
      display: inline-flex;
      align-items: center;
    }
    @media (max-width: 900px) {
      input, select, textarea, .field input, .input-select,
      .combo-search-box input[type="search"], .combo-chain-search, #log-filter,
      .accounts-table input, .accounts-table select, #log-filter { font-size: 16px !important; }
      .input-select { width: 100%; min-width: 0; }
      .accounts-table td.actions .btn,
      .accounts-table .account-proxy-form .btn,
      .accounts-table .account-session-form .btn,
      .accounts-table input, .accounts-table select { min-height: var(--touch-min); }
    }

    /* ===== Settings ===== */
    .setting-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 1.5rem; padding: 1.1rem 0; border-bottom: var(--bw) solid var(--border-subtle); }
    .setting-row:last-child { border-bottom: none; }
    .setting-info { flex: 1; min-width: 0; }
    .setting-info strong { display: block; font-size: 0.9rem; color: var(--text); margin-bottom: 0.2rem; }
    .setting-action { flex-shrink: 0; display: flex; align-items: center; }
    .setting-stack { flex-direction: column; align-items: stretch; gap: 0.7rem; width: 260px; }
    .setting-note { font-size: 0.8rem; margin-top: 0.25rem; }
    .setting-note-warning { color: var(--text); border-left: var(--bw-thick) solid var(--warning); padding-left: 0.5rem; }
    .setting-note-danger { color: var(--text); border-left: var(--bw-thick) solid var(--danger); padding-left: 0.5rem; }
    .settings-actions { position: sticky; bottom: calc(0.75rem + env(safe-area-inset-bottom)); z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; padding: 0.7rem 0.9rem; background: var(--surface); border: var(--bw) solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--hard); }
    .switch { position: relative; display: inline-block; width: 44px; height: 26px; flex-shrink: 0; cursor: pointer; }
    .switch input { opacity: 0; width: 0; height: 0; position: absolute; }
    .slider { position: absolute; inset: 0; background: var(--surface-2); border-radius: var(--radius); cursor: pointer; border: var(--bw) solid var(--line); }
    .slider::before { content: ""; position: absolute; width: 16px; height: 16px; left: 3px; top: 3px; background: var(--text); transition: transform 0.15s ease; }
    .switch input:checked + .slider { background: var(--text); }
    .switch input:checked + .slider::before { transform: translateX(18px); background: var(--surface); }
    .switch:hover .slider { border-color: var(--line); }
    .switch input:focus-visible + .slider { outline: 3px solid var(--focus-ring); outline-offset: 2px; }

    /* ===== Modal ===== */
    .modal-backdrop { position: fixed; inset: 0; padding: calc(1rem + env(safe-area-inset-top)) calc(1rem + env(safe-area-inset-right)) calc(1rem + env(safe-area-inset-bottom)) calc(1rem + env(safe-area-inset-left)); background: rgba(10, 10, 10, 0.55); display: none; align-items: center; justify-content: center; z-index: 1000; overflow-y: auto; }
    .modal-backdrop.open { display: flex; }
    .modal { background: var(--surface); border: var(--bw-thick) solid var(--line); border-radius: var(--radius-lg); padding: 1.5rem; width: 100%; max-width: 480px; box-shadow: var(--hard-lg); max-height: calc(100vh - 2rem); max-height: calc(100dvh - 2rem); overflow-y: auto; overscroll-behavior: contain; }
    .modal h3 { margin-bottom: 1rem; }
`;
