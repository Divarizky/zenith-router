import { escapeHtml } from "../html.js";
import { THEME_TOKENS_CSS } from "../theme.js";
import { resolveLanguage, t, DEFAULT_LANGUAGE } from "../i18n/index.js";
import {
  buildSessionCookieClearHeader,
  buildSessionCookieHeader,
  checkLoginLock,
  createSessionToken,
  DEFAULT_INITIAL_PASSWORD,
  hasValidDashboardSession,
  isLoginRequired,
  isUsingDefaultPassword,
  recordLoginFailure,
  recordLoginSuccess,
  revokeAllDashboardSessions,
  verifyDashboardPassword,
} from "../../services/dashboardAuth.js";
import {
  hasValidAdminToken,
  isAdminProtected,
  sanitizeAdminNext,
  verifyAdminToken,
  buildAdminCookieHeader,
  buildAdminCookieClearHeader,
} from "../../services/adminAuth.js";

function getClientIdentifier(c) {
  const remote = c.env?.incoming?.socket?.remoteAddress;
  return remote || "local";
}

/**
 * Halaman login dashboard:
 * - Menampilkan hint password default 123456 bila belum diganti.
 * - Menampilkan lockout bila terkena rate limiter.
 * - Form action ke /dashboard/login.
 */
export function renderDashboardLoginPage({
  next = "/dashboard",
  error = "",
  remaining = null,
  lockout = false,
  retryAfter = 0,
  lang = DEFAULT_LANGUAGE,
} = {}) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const safeNext = sanitizeAdminNext(next);
  const isAdminMode = isAdminProtected();
  const showDefaultHint = isUsingDefaultPassword() && !isAdminMode;
  const fieldId = isAdminMode ? "token" : "password";

  let alertHtml = "";
  if (lockout) {
    alertHtml = `<div class="alert alert-danger" role="alert">${currentLang === "en" ? "Too many failed attempts. Try again in" : "Terlalu banyak percobaan gagal. Coba lagi dalam"} <strong>${escapeHtml(retryAfter)} ${currentLang === "en" ? "seconds" : "detik"}</strong>.</div>`;
  } else if (error) {
    const attemptsText = remaining !== null ? (currentLang === "en" ? ` ${escapeHtml(remaining)} attempts remaining.` : ` Sisa ${escapeHtml(remaining)} percobaan sebelum terkunci.`) : "";
    alertHtml = `<div class="alert alert-danger" role="alert">${escapeHtml(error)}.${attemptsText}</div>`;
  } else if (showDefaultHint) {
    alertHtml = `<div class="alert alert-info">${currentLang === "en" ? "Initial password:" : "Password awal:"} <code>${escapeHtml(DEFAULT_INITIAL_PASSWORD)}</code>. ${currentLang === "en" ? "Change it in Settings after logging in." : "Ganti lewat menu Settings setelah masuk."}</div>`;
  }

  return `<!DOCTYPE html>
<html lang="${escapeHtml(currentLang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <link rel="icon" type="image/png" href="/logo.png">
  <script>
    // Terapkan tema tersimpan sebelum body dilukis, sama seperti dashboard.
    (function () {
      try {
        var stored = localStorage.getItem('zr-theme');
        var theme = stored === 'dark' || stored === 'light'
          ? stored
          : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
        document.documentElement.setAttribute('data-theme', theme);
      } catch (e) {}
    })();
  </script>
  <title>Login &middot; Zenith Router</title>
  <style>
    ${THEME_TOKENS_CSS}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      min-height: 100vh;
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: clamp(0.75rem, 4vw, 1.5rem);
    }
    code {
      background: var(--surface-2); padding: 0.15rem 0.4rem; border-radius: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.82rem; color: var(--text);
    }
    .login-card {
      position: relative;
      width: 100%; max-width: 380px;
      background: var(--surface);
      border: 2px solid var(--text);
      border-radius: 0;
      box-shadow: var(--hard);
      padding: clamp(1rem, 4vw, 1.75rem);
    }
    .login-card .hw-screw { top: 10px; }
    .login-card .hw-screw:first-child { left: 10px; }
    .login-card .hw-screw:nth-child(2) { right: 10px; }
    .login-label { display:block; margin-bottom:.6rem; color:var(--text-muted); font:800 var(--text-xs)/1.4 ui-monospace,monospace; letter-spacing:.08em; }
    .brand { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.25rem; }
    .brand img { width: 36px; height: 36px; border-radius: 0; object-fit: cover; display: block; }
    .brand h1 { font-size: 0.95rem; font-weight: 600; letter-spacing: -0.01em; }
    .brand p { font-size: var(--text-xs); color: var(--text-subtle); }
    .alert {
      padding: 0.6rem 0.75rem; border-radius: 0; font-size: 0.82rem;
      border: 1px solid var(--border); margin-bottom: 1rem;
    }
    .alert-info { color: var(--text); border-left: 4px solid var(--info); background: var(--surface-2); }
    .alert-danger { color: var(--text); border-left: 4px solid var(--danger); background: var(--surface-2); }
    .alert strong { font-weight: 600; }
    form { display: flex; flex-direction: column; gap: 0.9rem; }
    label { font-size: var(--text-xs); font-weight: 500; color: var(--text-muted); margin-bottom: -0.4rem; }
    input[type="password"] {
      width: 100%; background: var(--surface); border: 2px solid var(--text); color: var(--text);
      padding: 0.55rem 0.75rem; border-radius: 0; font-size: 0.88rem; font-family: inherit;
    }
    input[type="password"]:focus {
      outline: none; border-color: var(--text); box-shadow: 3px 3px 0 var(--accent);
    }
    input[type="password"]:disabled { opacity: 0.6; }
    button {
      margin-top: 0.15rem; padding: 0.55rem 0.95rem; border-radius: 0;
      border: 2px solid var(--line); background: var(--accent); color: #0a0a0a;
      font-size: 0.85rem; font-weight: 800; font-family: inherit; cursor: pointer;
      box-shadow: var(--hard-sm);
      transition: background 0.12s, transform 0.08s, box-shadow 0.08s;
    }
    button:hover:not(:disabled) { background: var(--accent-hover); transform: translate(-2px, -2px); box-shadow: var(--hard); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    .foot {
      margin-top: 1.1rem; padding-top: 0.9rem; border-top: 1px solid var(--border-subtle);
      font-size: var(--text-xs); color: var(--text-subtle); text-align: center;
    }
    @media (max-width: 900px) {
      input, select, textarea, input[type="password"] { font-size: 1rem; }
    }
  </style>
</head>
<body>
  <main class="login-card">
    <span class="hw-screw" aria-hidden="true"></span><span class="hw-screw" aria-hidden="true"></span>
    <span class="login-label">[AUTHENTICATION]</span>
    <div class="brand">
      <img src="/logo.png" alt="" />
      <div>
        <h1>“ZENITH DASHBOARD”</h1>
        <p>Personal AI Gateway</p>
      </div>
    </div>

    ${alertHtml}

    <form action="/dashboard/login" method="post">
      <input type="hidden" name="next" value="${escapeHtml(safeNext)}">
      <label for="${fieldId}">${isAdminMode ? (currentLang === "en" ? "Admin token" : "Token admin") : (currentLang === "en" ? "Dashboard password" : "Password dashboard")}</label>
      <input type="password" id="${fieldId}" name="${fieldId}" autocomplete="current-password" autofocus required ${lockout ? "disabled" : ""}>
      <button type="submit" ${lockout ? "disabled" : ""}>${escapeHtml(t("auth.login_button", {}, currentLang))}</button>
    </form>

    <p class="foot">Hanya dari loopback &middot; Sesi berlaku 24 jam</p>
  </main>
</body>
</html>`;
}

/** GET /dashboard/login: jika sudah punya sesi sah atau login tidak diwajibkan, langsung arahkan ke dashboard. */
export function handleDashboardLoginPage(c) {
  const next = sanitizeAdminNext(c.req.query("next"));
  const isReal = Boolean(c.env?.incoming?.socket?.remoteAddress);
  const required = isAdminProtected() || isLoginRequired(isReal);
  const alreadyAuth = (isAdminProtected() && hasValidAdminToken(c)) || hasValidDashboardSession(c);

  if (!required || alreadyAuth) {
    return c.redirect(next);
  }
  return c.html(renderDashboardLoginPage({ next, lang: resolveLanguage(c) }), 200);
}

/**
 * POST /dashboard/login: memvalidasi password atau token admin.
 * Memasang cookie sesi HMAC `zenith_session` (24 jam) bila berhasil.
 */
export async function handleDashboardLogin(c) {
  const body = await c.req.parseBody().catch(() => ({}));
  const next = sanitizeAdminNext(body.next);
  const passwordInput = String(body.password || body.token || "").trim();
  const clientId = getClientIdentifier(c);

  // Periksa apakah IP sedang terkunci oleh limiter
  const lock = checkLoginLock(clientId);
  const lang = resolveLanguage(c);
  if (lock.locked) {
    return c.html(
      renderDashboardLoginPage({ next, lockout: true, retryAfter: lock.retryAfter, lang }),
      429
    );
  }

  let isValid = false;

  if (isAdminProtected()) {
    // Mode admin: hanya token admin yang sah. Password dashboard (termasuk default 123456) ditolak.
    if (verifyAdminToken(passwordInput)) {
      isValid = true;
      c.header("Set-Cookie", buildAdminCookieHeader());
    }
  } else if (verifyDashboardPassword(passwordInput)) {
    // Mode normal: cek password dashboard
    isValid = true;
  }

  if (isValid) {
    recordLoginSuccess(clientId);
    const sessionToken = createSessionToken();
    const sessionCookie = buildSessionCookieHeader(sessionToken);

    if (isAdminProtected()) {
      const adminCookie = buildAdminCookieHeader();
      c.header("Set-Cookie", adminCookie);
      c.res.headers.append("Set-Cookie", sessionCookie);
    } else {
      c.header("Set-Cookie", sessionCookie);
    }

    return c.redirect(next);
  }

  // Catat kegagalan ke limiter sebelum respons apa pun, termasuk mode admin.
  const fail = recordLoginFailure(clientId);
  if (fail.locked) {
    return c.html(
      renderDashboardLoginPage({ next, lockout: true, retryAfter: fail.retryAfter, lang }),
      429
    );
  }

  // Jika proteksi admin aktif, kembalikan 403 Forbidden dengan pesan token admin salah
  if (isAdminProtected()) {
    return c.html(
      renderDashboardLoginPage({
        next,
        error: lang === "en" ? "Invalid admin token" : "Token admin salah",
        remaining: fail.remaining,
        lang,
      }),
      403
    );
  }

  // Gagal password biasa: tampilkan error 401
  return c.html(
    renderDashboardLoginPage({
      next,
      error: lang === "en" ? "Invalid password" : "Password salah",
      remaining: fail.remaining,
      lang,
    }),
    401
  );
}

/**
 * POST /dashboard/logout: cabut cookie sesi sekaligus seluruh sesi lain (F-03).
 * Epoch dinaikkan sehingga token yang sudah dicuri ikut mati.
 */
export async function handleDashboardLogout(c) {
  revokeAllDashboardSessions();
  const sessionClear = buildSessionCookieClearHeader();
  const adminClear = buildAdminCookieClearHeader();
  c.header("Set-Cookie", sessionClear);
  c.res.headers.append("Set-Cookie", adminClear);
  return c.redirect("/dashboard/login");
}
