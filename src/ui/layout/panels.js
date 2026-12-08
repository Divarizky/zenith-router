export const LAYOUT_PANEL_CSS = `    /* Dialog konfirmasi bersama: menggantikan confirm() bawaan browser. */
    .zr-confirm-backdrop { position: fixed; inset: 0; padding: calc(1rem + env(safe-area-inset-top)) calc(1rem + env(safe-area-inset-right)) calc(1rem + env(safe-area-inset-bottom)) calc(1rem + env(safe-area-inset-left)); background: rgba(10, 10, 10, 0.55); display: none; align-items: center; justify-content: center; z-index: 1300; }
    .zr-confirm-backdrop.open { display: flex; }
    .zr-confirm { background: var(--surface); color: var(--text); border: var(--bw-thick) solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--hard-lg); padding: 1.5rem; width: 100%; max-width: 440px; }
    .zr-confirm h3 { font-size: 1rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 0.75rem; }
    .zr-confirm p { color: var(--text-muted); margin-bottom: 0.5rem; line-height: 1.5; }
    .zr-confirm .modal-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 1.25rem; }

    /* ===== Bento HUD & Overview Asimetris ===== */
    .bento-split-grid {
      display: grid;
      grid-template-columns: 1.18fr 0.82fr;
      gap: 1.25rem;
      margin-bottom: 1.5rem;
      align-items: stretch;
    }
    @media (max-width: 1024px) {
      .bento-split-grid {
        grid-template-columns: 1fr;
      }
    }
    .bento-card {
      display: flex;
      flex-direction: column;
      padding: 1.25rem;
    }
    .card-header-neo {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 0.75rem;
      padding-bottom: 0.75rem;
      border-bottom: var(--bw) solid var(--line);
    }
    .endpoint-item {
      background: var(--surface-2);
      border: var(--bw) solid var(--line);
      padding: 0.75rem 0.85rem;
      box-shadow: 2px 2px 0 var(--shadow-ink);
    }
    .endpoint-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.45rem;
    }
    .endpoint-title-row {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .method-tag {
      display: inline-block;
      padding: 0.15rem 0.45rem;
      font-size: var(--text-xs);
      font-weight: 900;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      line-height: 1.2;
      border: var(--bw) solid var(--line);
    }
    .method-post {
      background: var(--accent);
      color: #ffffff;
      box-shadow: 1px 1px 0 var(--shadow-ink);
    }
    .method-get {
      background: var(--surface-3);
      color: var(--text);
      box-shadow: 1px 1px 0 var(--shadow-ink);
    }
    .endpoint-name {
      font-size: var(--text-sm);
      font-weight: 800;
      color: var(--text);
    }
    .endpoint-desc {
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .endpoint-code-box {
      background: var(--surface);
      border: var(--bw) solid var(--line);
      padding: 0.4rem 0.65rem;
      overflow-x: auto;
    }
    .endpoint-code-box code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      color: var(--text);
      white-space: nowrap;
      background: transparent;
      padding: 0;
      border: none;
    }
    .copy-btn {
      font-weight: 800;
      font-size: var(--text-xs);
      border: var(--bw) solid var(--line);
      box-shadow: 2px 2px 0 var(--shadow-ink);
      cursor: pointer;
      transition: transform 0.08s, box-shadow 0.08s, background 0.12s, color 0.12s;
    }
    .copy-btn:hover {
      transform: translate(-1px, -1px);
      box-shadow: 3px 3px 0 var(--shadow-ink);
    }
    .copy-btn.btn-copied {
      background: var(--success) !important;
      color: #0a0a0a !important;
      border-color: var(--line) !important;
    }

    .combo-tier-box {
      background: var(--surface-2);
      border: var(--bw) solid var(--line);
      padding: 0.75rem 0.85rem;
      box-shadow: 2px 2px 0 var(--shadow-ink);
    }
    .combo-tier-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.45rem;
    }
    .combo-tier-badge {
      display: inline-block;
      padding: 0.15rem 0.5rem;
      font-size: var(--text-xs);
      font-weight: 900;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      border: var(--bw) solid var(--line);
      box-shadow: 1px 1px 0 var(--shadow-ink);
    }
    .combo-tier-badge.smart {
      background: var(--accent);
      color: #ffffff;
    }
    .combo-tier-badge.fast {
      background: var(--accent-lime);
      color: #0a0a0a;
    }
    .combo-tier-badge.free {
      background: var(--success);
      color: #0a0a0a;
    }
    .combo-tier-sub {
      font-size: var(--text-xs);
      font-weight: 700;
      color: var(--text-muted);
    }
    .combo-tier-count {
      font-size: var(--text-xs);
      font-weight: 800;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--text);
    }
    .combo-chips {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .combo-chip {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      background: var(--surface);
      border: var(--bw) solid var(--line);
      padding: 0.25rem 0.5rem;
      font-size: var(--text-xs);
      overflow: hidden;
    }
    .chip-rank {
      font-weight: 900;
      font-size: var(--text-xs);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--accent);
      flex-shrink: 0;
    }
    .chip-id {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      color: var(--text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      background: transparent;
      padding: 0;
      border: none;
    }
    .combo-empty-hint {
      font-size: var(--text-xs);
      color: var(--text-subtle);
      font-style: italic;
      padding: 0.25rem 0;
    }
    .combo-free-desc {
      font-size: var(--text-xs);
      color: var(--text);
      line-height: 1.45;
    }

    /* ===== Stat ===== */
    .stat .value { font-size: 1.7rem; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .stat .label { color: var(--text-muted); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; font-weight: 800; }
    .stat .sub { color: var(--text-subtle); font-size: var(--text-xs); margin-top: 0.2rem; }

    /* ===== Responsif ===== */
    @media (max-width: 1200px) {
      .sidebar-user { display: none; }
      .main-header { margin: 0 calc(var(--page-pad) * -1) 1.25rem calc(var(--page-pad) * -1); padding: 0.85rem var(--page-pad); }
    }
    @media (max-width: 900px) {
      .bento-split-grid { grid-template-columns: 1fr; }
      .main { padding: 0 var(--page-pad) 4rem; }
      .setting-row { flex-direction: column; align-items: stretch; gap: 0.6rem; }
      .setting-action .input-select { width: 100%; }
      .settings-actions { flex-direction: column-reverse; align-items: stretch; }
      .settings-actions .btn { width: 100%; }
    }
    @media (max-width: 860px) {
      /* Target sentuh interaktif minimal 44x44 px pada layar tablet dan ponsel. */
      .btn, .btn-sm, .btn-icon, .nav-link, .btn-ghost { min-height: var(--touch-min); min-width: var(--touch-min); }
      .btn-sm { padding: 0.5rem 0.9rem; }
      .setting-stack { width: 100%; }
    }
    @media (max-width: 900px) {
      .app-shell { flex-direction: column; }
      .main-content { overflow-y: visible; overflow-x: clip; }
      body.nav-open { overflow: hidden; }
      body.nav-open .sidebar-backdrop { display: block; }
      .main-header {
        position: sticky; top: 0; z-index: 40;
        margin: 0 calc(var(--page-pad) * -1) 1rem calc(var(--page-pad) * -1);
        padding: 0.6rem calc(var(--page-pad) + env(safe-area-inset-right)) 0.6rem calc(var(--page-pad) + env(safe-area-inset-left));
        padding-top: calc(0.6rem + env(safe-area-inset-top));
      }
      .sidebar-toggle { display: flex; }
      .sidebar {
        position: fixed; top: env(safe-area-inset-top); left: env(safe-area-inset-left); bottom: env(safe-area-inset-bottom); height: auto;
        width: var(--sidebar-w); max-width: 85vw;
        transform: translateX(-100%); transition: transform 0.25s ease-out;
        border-right: var(--bw-thick) solid var(--line); border-bottom: none;
        padding-bottom: calc(1rem + env(safe-area-inset-bottom));
        box-shadow: 4px 0 0 var(--shadow-ink); z-index: 90;
      }
      body.nav-open .sidebar { transform: translateX(0); }
      .sidebar-nav {
        flex-direction: column; overflow-x: visible; overflow-y: auto;
        gap: 0.25rem; padding-bottom: 0;
      }
      .sidebar-footer {
        flex-direction: column; align-items: stretch; justify-content: center;
        margin-top: auto; padding-top: 0.75rem; border-top: var(--bw) solid var(--border-subtle);
        gap: 0.5rem;
      }
      .sidebar-status { display: none; }
      .sidebar-actions { width: 100%; justify-content: flex-start; gap: 0.5rem; }
      .sidebar-actions .sidebar-lang-form { flex: 0 0 auto; width: auto; }
      .sidebar-actions .sidebar-lang-btn { width: auto; }
      .sidebar-actions #theme-toggle { flex: 0 0 auto; width: auto; }
      .sidebar-actions .sidebar-logout-form { flex: 1; min-width: 0; width: auto; }
      .sidebar-actions .sidebar-logout-btn { width: 100%; white-space: nowrap; }
      .main-header-title h2 { font-size: 1.1rem; }
      .nav-link { padding: 0.5rem 0.65rem; font-size: var(--text-sm); }
    }
    @media (max-width: 640px) {
      .brand-text h1 { font-size: 0.85rem; }
      .brand small { font-size: var(--text-xs); }
      .main-header-status { display: none; }
      .stat .value { font-size: 1.4rem; }
      .quota-grid { grid-template-columns: 1fr; }
      .grid { grid-template-columns: 1fr; }
      .btn-row { flex-direction: column; }
      .btn-row .btn { width: 100%; }
      .proxy-row { flex-direction: column; align-items: stretch; gap: 0.5rem; padding: 0.75rem 0; }
      .proxy-actions { justify-content: flex-end; }
    }
    @media (max-width: 480px) {
      :root { --sidebar-w: 280px; }
      .sidebar { max-width: 90vw; }
      .main { padding: 0 var(--page-pad) 3rem; }
      .card { padding: 1rem; margin-bottom: 1rem; }
      .window-header { flex-wrap: wrap; }
      table { font-size: var(--text-xs); }
      th, td { padding: 0.5rem 0.4rem; }
    }
    @media (max-width: 380px) {
      :root { --sidebar-w: 260px; --page-pad: 0.75rem; }
      .brand { gap: 0.4rem; }
      .brand-logo { width: 28px; height: 28px; }
      .brand-text h1 { font-size: 0.8rem; }
      .nav-link { padding: 0.5rem; }
    }

    /* ===== Toast hasil aksi & tombol sibuk ===== */
    .zr-toast {
      position: fixed; right: 1.25rem; bottom: calc(1.25rem + env(safe-area-inset-bottom)); z-index: 1200;
      max-width: 22rem; padding: 0.75rem 1rem;
      background: var(--surface); color: var(--text);
      border: var(--bw) solid var(--line); border-radius: var(--radius);
      box-shadow: var(--hard); font-size: 0.85rem;
    }
    .zr-toast-error { border-color: var(--danger); }
    @media (max-width: 480px) {
      .zr-toast { left: 0.75rem; right: 0.75rem; max-width: none; bottom: calc(0.75rem + env(safe-area-inset-bottom)); }
    }
    button.is-busy, input.is-busy { position: relative; opacity: 0.7; pointer-events: none; }
    button.is-busy:not(.btn-icon)::after, input.is-busy::after {
      content: ""; width: 0.8em; height: 0.8em; margin-left: 0.5em;
      display: inline-block; vertical-align: -0.12em;
      border: var(--bw) solid currentColor; border-top-color: transparent;
      animation: zr-spin 0.7s linear infinite;
    }
    button.btn-icon.is-busy svg { animation: zr-spin 0.7s linear infinite; }
    @keyframes zr-spin { to { transform: rotate(360deg); } }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
    }
`;
