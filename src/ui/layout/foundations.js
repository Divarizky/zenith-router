export const LAYOUT_FOUNDATION_CSS = `    [data-theme="dark"] .btn-pink,
    [data-theme="dark"] .btn-lime,
    [data-theme="dark"] .btn-success,
    [data-theme="dark"] .btn-warning,
    [data-theme="dark"] .btn-danger,
    [data-theme="dark"] .update-banner > button { color: #0a0a0a; }
    [data-theme="dark"] .btn-danger:hover { color: #ffffff; }
    [data-theme="dark"] ::selection { color: #ffffff; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body {
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background-color: var(--bg);
      background-image:
        repeating-linear-gradient(0deg, var(--grid-line) 0 1px, transparent 1px 32px),
        repeating-linear-gradient(90deg, var(--grid-line) 0 1px, transparent 1px 32px);
      color: var(--text);
      font-size: var(--text-base);
      line-height: var(--leading);
      min-height: 100vh;
      min-height: 100dvh;
      -webkit-tap-highlight-color: transparent;
    }
    button, a, input, select, textarea, summary, label { touch-action: manipulation; }
    a { color: inherit; }
    code, kbd, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    ::selection { background: var(--accent); color: #ffffff; }
    :focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 2px; }
    /* Shared editorial hardware language: square geometry, readable labels, tactile controls. */
    .duct-tape { display: inline-block; width: fit-content; max-width: 100%; margin-bottom: 0.15rem; padding: 0.2rem 0.65rem; background: #ccff00; color: #09090b; border: 2px solid #09090b; box-shadow: 3px 3px 0 var(--shadow-ink); transform: rotate(-1deg); font: 900 var(--text-xs)/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .06em; text-transform: uppercase; }
    .z-dashed { border: 2px dashed var(--border-subtle); background: var(--surface-2); padding: .65rem .8rem; overflow-wrap: anywhere; }
    .hw-screw { position: absolute; width: 9px; height: 9px; border: 2px solid var(--text-subtle); background: var(--surface-3); border-radius: 50%; }
    .hw-screw::after { content: ''; position: absolute; width: 5px; height: 1px; background: var(--text-subtle); left: 0; top: 2px; transform: rotate(-35deg); }
    .editorial-label { display: inline-flex; align-items: center; min-height: 1.4rem; padding: .08rem .35rem; border: 1px dashed var(--border-subtle); color: var(--text-muted); font: 800 var(--text-xs)/1.25 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .06em; }
    .editorial-title { font-weight: 900; letter-spacing: -.035em; text-transform: uppercase; }
    .editorial-title::before, .editorial-title::after { content: '“'; color: var(--text-subtle); }
    .editorial-title::after { content: '”'; }
    @media (max-width: 700px) { button, .btn, .nav-link, .page-tab, .switch, .sidebar-actions button { min-height: var(--touch-min); } }
    .nav-link.active { color: #09090b; background: #ccff00; border-color: #09090b; box-shadow: 0 0 0 2px rgba(204,255,0,.22), 0 0 18px rgba(204,255,0,.48), 3px 3px 0 var(--shadow-ink); }
    .pill-success { color: #09090b; }
    [data-theme="dark"] .pill-success { color: #09090b; }
    .num { font-variant-numeric: tabular-nums; }

    /* ===== App Shell & Sidebar Vertikal Neo-Brutalist ===== */
    .app-shell {
      display: flex;
      min-height: 100vh;
      min-height: 100dvh;
      width: 100%;
      background: var(--bg);
      overflow-x: clip;
    }
    .sidebar {
      width: var(--sidebar-w);
      min-width: var(--sidebar-w);
      max-width: var(--sidebar-w);
      background: var(--surface);
      border-right: var(--bw-thick) solid var(--line);
      position: sticky;
      top: 0;
      height: 100vh;
      height: 100dvh;
      display: flex;
      flex-direction: column;
      padding: 1.25rem 1rem 1rem;
      box-sizing: border-box;
      z-index: 50;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    .sidebar-header {
      margin-bottom: 1.25rem;
    }
    .brand { display: flex; align-items: center; gap: 0.65rem; flex-shrink: 0; }
    .brand-logo {
      width: 36px; height: 36px;
      border: var(--bw-thick) solid var(--line);
      box-shadow: 2px 2px 0 var(--shadow-ink);
      object-fit: cover; display: block; background: transparent; flex-shrink: 0;
    }
    .brand-text {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .brand h1 {
      font-size: 0.95rem;
      font-weight: 900;
      letter-spacing: 0.04em;
      line-height: 1.2;
      text-transform: uppercase;
      margin: 0;
      color: var(--text);
    }
    .brand small {
      display: inline-block;
      align-self: flex-start;
      padding: 0.1rem 0.4rem;
      background: var(--surface-2);
      border: var(--bw) solid var(--line);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: var(--text-xs);
      font-weight: 800;
      color: var(--text);
      box-shadow: 1px 1px 0 var(--shadow-ink);
      line-height: 1.2;
    }
    .sidebar-nav {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      flex: 1 1 auto;
      min-width: 0;
    }
    .nav-link {
      display: flex; align-items: center; gap: 0.65rem;
      padding: 0.55rem 0.75rem;
      border: 2px solid transparent;
      color: var(--text-muted); text-decoration: none;
      font-size: 0.85rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.02em;
      white-space: nowrap;
      min-width: 0;
      transition: color 0.12s, background 0.12s, border-color 0.12s, transform 0.08s, box-shadow 0.08s;
    }
    .nav-link span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .nav-link:hover {
      color: var(--text);
      background: var(--surface-2);
      border: 2px solid var(--line);
      box-shadow: 3px 3px 0 var(--shadow-ink);
      transform: translate(-1px, -1px);
    }
    .nav-link.active {
      color: #ffffff;
      background: var(--accent);
      border: 2px solid var(--line);
      box-shadow: 3px 3px 0 var(--shadow-ink);
    }
    .nav-link svg { flex-shrink: 0; }
    .sidebar-footer {
      margin-top: auto;
      padding-top: 1rem;
      border-top: var(--bw-thick) solid var(--line);
      display: flex;
      flex-direction: column;
      gap: 0.65rem;
      flex-shrink: 0;
    }
    .sidebar-status {
      display: flex;
      align-items: center;
    }
    .sidebar-status .pill {
      width: 100%;
      justify-content: center;
      font-size: var(--text-xs);
      font-weight: 800;
      border: var(--bw) solid var(--line);
      box-shadow: 2px 2px 0 var(--shadow-ink);
    }
    .sidebar-actions {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .sidebar-actions .sidebar-lang-form {
      margin: 0;
      flex: 0 0 auto;
    }
    .sidebar-actions .sidebar-lang-btn {
      min-width: 2.2rem;
      padding: 0.4rem 0.55rem;
      font-weight: 800;
    }
    .sidebar-actions #theme-toggle {
      flex: 0 0 auto;
    }
    .sidebar-actions .sidebar-logout-form {
      margin: 0;
      flex: 1;
      min-width: 0;
    }
    .sidebar-actions .sidebar-logout-btn {
      width: 100%;
      justify-content: center;
      white-space: nowrap;
      padding: 0.4rem 0.65rem;
      font-weight: 800;
    }
    .sidebar-user { color: var(--text-subtle); font-size: var(--text-xs); }
    @media (max-width: 1100px) { .sidebar-user { display: none; } }
    .sidebar-user form { margin: 0; display: inline; }
    /* Tombol tema: ikon bulan saat terang, matahari saat gelap. */
    .theme-icon { display: none; align-items: center; justify-content: center; }
    .theme-icon-moon { display: inline-flex; }
    [data-theme="dark"] .theme-icon-moon { display: none; }
    [data-theme="dark"] .theme-icon-sun { display: inline-flex; }
    #update-badge:empty { display: none; }

    /* Banner update: garis kiri tebal pink, tombol pink aksen */
    .update-banner {
      display: grid; grid-template-columns: 1fr auto;
      align-items: center; gap: 0.45rem 0.5rem;
      margin: 0 0 0.85rem; padding: 0.65rem 0.75rem;
      background: var(--surface);
      border: var(--bw) solid var(--line);
      border-left-width: 6px; border-left-color: var(--accent-pink);
      font-size: var(--text-xs); color: var(--text);
      box-shadow: var(--hard-sm);
      animation: fadeIn 0.2s ease-in-out;
    }
    .update-banner > span {
      font-weight: 800; color: var(--text);
      display: inline-flex; align-items: center; gap: 0.4rem; font-size: var(--text-xs);
    }
    .update-banner > span::before {
      content: ""; width: 8px; height: 8px;
      background: var(--accent-pink); display: inline-block; flex-shrink: 0;
    }
    .update-banner > a {
      color: var(--text-muted); font-size: var(--text-xs); text-decoration: none;
      padding: 0.15rem 0.5rem; border: var(--bw) solid var(--border);
      background: var(--surface-2);
      transition: color 0.12s, background 0.12s;
      justify-self: end; display: inline-flex; align-items: center; gap: 0.2rem;
    }
    .update-banner > a::after { content: " \\2197"; font-size: var(--text-xs); }
    .update-banner > a:hover { color: var(--accent); background: var(--surface-3); }
    .update-banner > button {
      grid-column: 1 / -1; width: 100%; margin-top: 0.15rem;
      padding: 0.35rem 0.65rem; font-size: var(--text-xs); font-weight: 800;
      height: 30px; background: var(--accent-pink); color: #0a0a0a;
      border: var(--bw) solid var(--line); cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 0.35rem;
      transition: transform 0.08s, box-shadow 0.08s, background 0.12s;
    }
    .update-banner > button:hover { background: var(--accent-pink-hover); transform: translate(-2px, -2px); box-shadow: var(--hard-sm); }
    .update-banner > button:active { transform: translate(1px, 1px); box-shadow: none; }

    #upgrade-overlay {
      position: fixed; inset: 0; z-index: 200;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: rgba(10, 10, 10, 0.82);
      color: #fafafa; font-size: 0.95rem; text-align: center; padding: 2rem;
    }

    /* ===== Main Content & Main Header ===== */
    .main-content {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg);
      overflow-y: auto;
      overflow-x: clip;
    }
    .main-header {
      background: var(--surface);
      border-bottom: var(--bw-thick) solid var(--line);
      margin: 0 calc(var(--page-pad) * -1) 1.75rem calc(var(--page-pad) * -1);
      padding: 1rem var(--page-pad);
      box-shadow: 0 2px 0 var(--shadow-ink);
    }
    .main-header .topbar {
      margin-bottom: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 0.75rem 1rem;
    }
    .main-header-title {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.45rem;
      min-width: 0;
      flex: 1 1 auto;
    }
    .main-header-title .crumb {
      margin-bottom: 0;
      font-size: var(--text-xs);
      font-weight: 700;
      color: var(--text-subtle);
    }
    .main-header-title .crumb a {
      color: var(--text-muted);
      text-decoration: none;
    }
    .main-header-title .crumb a:hover {
      color: var(--accent);
      text-decoration: underline;
    }
    .main-header-title h2 {
      margin: 0;
      font-size: clamp(1.1rem, 1rem + 0.35vw, 1.35rem);
      font-weight: 900;
      letter-spacing: -0.02em;
      overflow-wrap: anywhere;
    }
    .main-header-status {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .main-header-status .pill {
      font-size: var(--text-xs);
      font-weight: 800;
      border: var(--bw) solid var(--line);
      box-shadow: 2px 2px 0 var(--shadow-ink);
    }
    .main { min-width: 0; width: 100%; max-width: var(--content-max); margin-inline: auto; padding: 0 var(--page-pad) 5rem; }
    .sidebar-toggle {
      display: none;
      align-items: center;
      justify-content: center;
      width: var(--touch-min);
      height: var(--touch-min);
      flex-shrink: 0;
      padding: 0;
      background: var(--surface);
      color: var(--text);
      border: var(--bw) solid var(--line);
      box-shadow: var(--hard-sm);
      cursor: pointer;
    }
    .sidebar-toggle:hover { background: var(--surface-2); }
    .sidebar-toggle:active { transform: translate(2px, 2px); box-shadow: none; }
    .sidebar-toggle .icon-close { display: none; }
    body.nav-open .sidebar-toggle .icon-menu { display: none; }
    body.nav-open .sidebar-toggle .icon-close { display: inline-flex; }
    .sidebar-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      z-index: 80;
      background: rgba(10, 10, 10, 0.55);
      border: none;
      padding: 0;
    }
    /* Window bar retro: judul, indikator, dan kontrol _ □ ✕ */
    .window-header { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; padding: 0.5rem 0.75rem; background: var(--accent); color: #ffffff; border-bottom: var(--bw) solid var(--line); }
    .window-header-lime { background: var(--accent-lime, #ccff00); color: #000000; border-bottom: var(--bw) solid #000000; }
    .window-header-lime .window-title { color: #000000; font-weight: 900; }
    .window-header-lime .window-controls span { background: #ffffff; color: #000000; border-color: #000000; }
    .window-header-lime .window-controls .wc-close { background: var(--danger); color: #000000; border-color: #000000; }
    .window-header-blue { background: #2563eb; color: #ffffff; border-bottom: var(--bw) solid var(--line); }
    .window-header-blue .window-title { color: #ffffff; font-weight: 900; }
    .window-header-blue .window-controls span { border: 1.5px solid #000000; background: #ffffff; color: #000000; box-shadow: 2px 2px 0 #000000; }
    .window-header-blue .window-controls .wc-close { border: 1.5px solid #000000; background: var(--danger); color: #000000; }
    .window-header-blue #log-status { border: 1.5px solid #000000; box-shadow: 2px 2px 0 #000000; }
    .window-header-blue #log-filter { border: 1.5px solid #000000; box-shadow: 2px 2px 0 #000000; }
    .window-header-blue .btn { border: 1.5px solid #000000; box-shadow: 2px 2px 0 #000000; }
    .window-title { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: var(--text-xs); font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; }
    .window-controls { display: inline-flex; gap: 0.3rem; }
    .window-controls span { display: inline-flex; align-items: center; justify-content: center; width: 1.25rem; height: 1.25rem; background: var(--surface); color: var(--text); border: var(--bw) solid var(--line); font-size: var(--text-xs); font-weight: 800; line-height: 1; }
    .window-header-card { margin: calc(-1 * var(--space-4)) calc(-1 * var(--space-4)) var(--space-4); border-top: 0; }
    .window-controls .wc-close { background: var(--danger); color: #0a0a0a; }
    .stat-index { position: absolute; top: 0.5rem; right: 0.7rem; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: var(--text-xs); font-weight: 800; color: var(--text-subtle); }
    .card.stat { position: relative; }
    .endpoint-table th, .endpoint-table td { border: var(--bw) solid var(--line); }
    .page-tabs { display: flex; gap: 0.35rem; margin-bottom: 1.25rem; border-bottom: var(--bw) solid var(--border-subtle); flex-wrap: wrap; }
    .page-tab { padding: 0.45rem 0.9rem; color: var(--text-muted); text-decoration: none; font-size: 0.88rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.03em; border-bottom: var(--bw-thick) solid transparent; margin-bottom: -2px; }
    .page-tab:hover { color: var(--text); background: var(--surface-2); }
    .page-tab.active { color: var(--text); border-bottom-color: var(--text); background: var(--accent-soft); }
    .crumb { color: var(--text-subtle); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.82rem; margin-bottom: 1rem; }
    .crumb a { color: var(--text-muted); text-decoration: none; }
    .crumb a:hover { color: var(--text); }
    .back-nav { margin-bottom: 1.25rem; }
    .back-link {
      display: inline-flex; align-items: center; gap: 0.45rem;
      color: var(--text-muted); text-decoration: none;
      font-size: 0.85rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em;
      padding: 0.35rem 0.6rem;
      background: var(--surface); border: var(--bw) solid var(--border);
      box-shadow: var(--hard-sm);
      transition: background 0.12s, color 0.12s, border-color 0.12s, transform 0.08s, box-shadow 0.08s;
    }
    .back-link:hover { color: var(--text); background: var(--surface-2); border-color: var(--line); transform: translate(-2px, -2px); box-shadow: var(--hard); }
    .back-link:active { transform: translate(1px, 1px); box-shadow: none; }
    .back-link svg { flex-shrink: 0; }

    /* ===== Sub-navigasi section pada halaman detail ===== */
    .detail-subnav {
      position: sticky; top: 0; z-index: 40;
      display: flex; gap: 0.25rem; flex-wrap: wrap;
      padding: 0.45rem 0.6rem; margin-bottom: 1.25rem;
      background: var(--surface); border: var(--bw) solid var(--line); border-radius: var(--radius);
      box-shadow: var(--hard-sm);
    }
    .detail-subnav a {
      color: var(--text-muted); text-decoration: none;
      font-size: 0.82rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em;
      padding: 0.3rem 0.6rem;
    }
    .detail-subnav a:hover { color: var(--text); background: var(--surface-2); }
    #ringkasan, #akun, #batas, #model { scroll-margin-top: 4rem; }

    /* ===== Pill status: gaya badge LIVE (latar penuh, teks hitam / kontras WCAG) ===== */
    .pill {
      display: inline-flex; align-items: center; gap: 0.35rem;
      padding: 0.16rem 0.5rem;
      border: 1.5px solid var(--line);
      border-radius: 0px;
      background: var(--surface);
      /* Teks hitam, bukan warna status: kontras teks berwarna di atas putih gagal WCAG. */
      color: var(--text);
      font-size: var(--text-xs); font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em;
      white-space: nowrap;
    }
    .pill-success { background: var(--success); border: 1.5px solid var(--line); color: #0a0a0a; font-weight: 800; }
    .pill-lime { background: var(--accent-lime); border: 1.5px solid #000000; color: #000000; font-weight: 800; }
    .pill-warning { background: var(--warning); border: 1.5px solid var(--line); color: #0a0a0a; }
    .pill-danger { background: var(--danger); border: 1.5px solid var(--line); color: #0a0a0a; }
    .pill-info { background: var(--info); border: 1.5px solid var(--line); color: #0a0a0a; }
    .pill-accent { background: var(--accent); border: 1.5px solid var(--line); color: #ffffff; }
    .pill-pink { background: var(--accent-pink); border: 1.5px solid var(--line); color: #0a0a0a; }
    .pill-muted { background: transparent; border: 1.5px solid var(--line); color: var(--text-muted); }
    .pill .dot, .pill svg { flex-shrink: 0; }
    .dot { display: inline-block; width: 8px; height: 8px; background: currentColor; }
    .dot-success { background: var(--success); border-radius: 50%; }
    .pill-success .dot-success, .pill-lime .dot-success { background: #000000; border: none; }
    .dot-warning { background: var(--warning); }
    .dot-danger { background: var(--danger); }
    .dot-accent { background: var(--accent); }
    .dot-pink { background: var(--accent-pink); }
    .pill-row { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.75rem; }

`;
