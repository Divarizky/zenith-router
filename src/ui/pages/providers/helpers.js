import { getProvider, getProviderModels } from "../../../providers/index.js";
import { isConnectionFullyCooledDown } from "../../../services/auth.js";
import { isConnectionExhausted } from "../../../services/quota.js";
import { getModelSyncState } from "../../../services/modelOverrides.js";
import { getSyncIntervalMs } from "../../../services/modelSync.js";
import { FREE_TIER_BUDGETS, FREE_TIER_TOS } from "../../../config/freeTierCatalog.js";
import { getProxyRotationStrategy } from "../../../services/proxyPools.js";
import { escapeHtml } from "../../html.js";
import { getProviderIconPath } from "../../assets.js";

export const SECTIONS = [
  { category: "custom", title: "Custom Providers", hint: "Endpoint kustom OpenAI / Anthropic-compatible (Local LLM, LM Studio, vLLM, self-hosted, dll)." },
  { category: "oauth", title: "OAuth Providers", hint: "Login dengan akun langganan, lalu tempel token di sini." },
  { category: "free", title: "Free Tier Providers", hint: "Provider gratis. Yang berlabel Siap bisa dipakai tanpa akun." },
  { category: "apikey", title: "API Key Providers", hint: "Butuh API key dari vendor." },
];

export function primaryAlias(p) {
  return Array.isArray(p.alias) ? p.alias[0] : p.alias || p.id;
}

/** Link to the vendor page where an API key is created (only providers that declare keyUrl). */
export function keyLink(p, label = "Buat API key") {
  if (!p.keyUrl) return "";
  return `<a class="key-link" href="${escapeHtml(p.keyUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} di ${escapeHtml(p.name)} &#8599;</a>`;
}

export function providerUrl(id) {
  return `/dashboard/providers/${encodeURIComponent(id)}`;
}

/** Redirect target after a form action; only known provider ids are echoed back. */
export function backTo(providerId) {
  const p = getProvider(providerId);
  return p ? providerUrl(p.id) : "/dashboard/providers";
}

export const IMPORT_MODE_LABELS = {
  all: "Semua model",
  free: "Hanya model gratis",
};

/** Fixed notice texts keyed by the result code in the redirect query; never echo raw input. */
export function importNotice(query = {}, provider = null) {
  if (query.notice === "custom_provider_added") return { ok: true, text: "Custom provider berhasil ditambahkan." };
  if (query.notice === "custom_provider_deleted") return { ok: true, text: "Custom provider berhasil dihapus." };
  if (query.notice === "custom_provider_invalid") return { ok: false, text: "Gagal: Nama, Prefix unik, dan Base URL wajib diisi dengan benar." };
  if (query.notice === "custom_provider_conflict") return { ok: false, text: "Gagal: Prefix sudah dipakai oleh provider lain." };
  if (query.notice === "test_ok") {
    return { ok: true, text: query.msg ? `Koneksi berhasil: ${escapeHtml(String(query.msg))}` : "Koneksi berhasil." };
  }
  if (query.notice === "test_fail") {
    return { ok: false, text: "Koneksi gagal: " + escapeHtml(String(query.msg || "tidak diketahui")) };
  }
  if (query.notice === "test_no_base") {
    return { ok: false, text: "Provider ini tidak memiliki endpoint untuk diuji." };
  }
  if (query.notice === "acp_saved") return { ok: true, text: "Pengaturan ACP disimpan." };
  if (query.notice === "agy_login_added") return { ok: true, text: "Login Agy berhasil diverifikasi dan worker ACP didaftarkan." };
  if (query.notice === "acp_invalid") return { ok: false, text: "Namespace worker ACP tidak valid atau duplikat. Gunakan ID worker yang sudah diprovisikan lokal." };
  if (query.notice === "account_added") return { ok: true, text: "Akun berhasil ditambahkan." };
  if (query.notice === "account_exists") {
    return { ok: true, text: "Sesi ini sudah terdaftar sebagai akun. Tidak ada akun baru yang ditambahkan." };
  }
  if (query.notice === "account_deleted") return { ok: true, text: "Akun berhasil dihapus." };
  if (query.notice === "account_moved") return { ok: true, text: "Urutan akun diperbarui." };
  if (query.notice === "proxy_invalid") {
    return { ok: false, text: "Alamat proxy tidak valid. Gunakan skema http:// — aturan yang sama dengan daftar proxy." };
  }
  if (query.notice === "proxy_updated") return { ok: true, text: "Proxy akun diperbarui." };
  if (query.notice === "rotation_updated") return { ok: true, text: "Strategi rotasi proxy diperbarui." };
  if (query.notice === "concurrency_updated") return { ok: true, text: "Batas sesi paralel diperbarui." };
  if (query.notice === "concurrency_invalid") {
    return { ok: false, text: "Batas sesi paralel harus bilangan bulat 1 sampai 10. Kosongkan untuk memakai nilai bawaan." };
  }
  if (query.notice === "rotation_invalid") {
    return { ok: false, text: "Strategi rotasi tidak dikenal. Pilih Tidak aktif, Bergiliran, atau Acak." };
  }
  if (query.notice === "import_failed") {
    return { ok: false, text: "Import gagal: login tidak ditemukan di aplikasi lokal. Login dulu di CLI/IDE provider ini." };
  }
  if (query.notice === "custom_added") return { ok: true, text: "Custom model berhasil ditambahkan." };
  if (query.notice === "custom_deleted") return { ok: true, text: "Custom model berhasil dihapus." };
  if (query.notice === "model_disabled") {
    const count = Number.parseInt(query.count, 10);
    return { ok: true, text: count > 1 ? `${count} model dinonaktifkan.` : "Model dinonaktifkan." };
  }
  if (query.notice === "model_enabled") {
    const count = Number.parseInt(query.count, 10);
    return { ok: true, text: count > 1 ? `${count} model diaktifkan kembali.` : "Model diaktifkan kembali." };
  }

  const count = Number.parseInt(query.count, 10) || 0;
  const retired = Number.parseInt(query.retired, 10) || 0;
  const status = Number.parseInt(query.status, 10);
  const httpSuffix = Number.isFinite(status) ? ` (HTTP ${status})` : "";
  switch (query.sync) {
    case "synced":
      return {
        ok: true,
        text: provider?.syncAllModels
          ? `Sinkron selesai: ${count} model chat dari katalog resmi provider.`
          : `Sinkron selesai: ${count} model gratis.${retired > 0 ? ` ${retired} model bawaan disembunyikan karena sudah tidak ada di provider.` : ""}`,
      };
    case "refreshed":
      return {
        ok: true,
        text: count > 0 ? `Katalog diperbarui: ${count} model bawaan sudah tidak ada di provider.` : "Katalog sudah sesuai dengan provider.",
      };
    case "empty":
      return {
        ok: false,
        text: `Sinkron gagal: provider tidak mengembalikan daftar model. ${
          provider?.syncAllModels ? "Katalog chat" : provider?.freeModelSync ? "Daftar gratis" : "Katalog"
        } sebelumnya tetap dipakai.`,
      };
    case "no_account":
      return { ok: false, text: "Sinkron gagal: butuh akun untuk mengambil daftar model." };
    case "upstream_error":
      return { ok: false, text: `Sinkron gagal${httpSuffix}. Daftar sebelumnya tetap dipakai.` };
    case "unsupported":
      return { ok: false, text: "Provider ini tidak disinkron otomatis." };
  }
  switch (query.import) {
    case "imported":
      return { ok: true, text: `${count} model berhasil di-import.` };
    case "cleared":
      return { ok: true, text: "Model hasil import dihapus." };
    case "deleted":
      return { ok: true, text: `${count} model hasil import dihapus.` };
    case "empty":
      return { ok: false, text: "Tidak ada model yang cocok dengan pilihan import." };
    case "no_account":
      return { ok: false, text: "Tambahkan akun dulu. Daftar model provider ini butuh kredensial." };
    case "upstream_error":
      return {
        ok: false,
        text: `Gagal mengambil daftar model dari provider${Number.isFinite(status) ? ` (HTTP ${status})` : ""}.`,
      };
    case "unsupported":
      return { ok: false, text: "Provider ini belum mendukung import model." };
    default:
      return null;
  }
}

export const WIB_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** DD-MM-YYYY HH:mm WIB */
export function formatWib(ms) {
  const parts = Object.fromEntries(WIB_FORMAT.formatToParts(new Date(Number(ms))).map((x) => [x.type, x.value]));
  return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute} WIB`;
}


/** One-line sync status for providers with freeModelSync or catalogRefresh. */
export function syncSummary(p) {
  const state = getModelSyncState(p.id);
  const hours = getSyncIntervalMs() / 3_600_000;
  // syncAllModels providers publish their whole chat catalog; the rest only
  // publish the free part of theirs.
  const subject = p.syncAllModels ? "Katalog chat" : p.freeModelSync ? "Model gratis" : "Katalog model";
  const schedule =
    hours > 0
      ? `${subject} disinkron otomatis tiap ${hours} jam.`
      : "Sinkron otomatis dimatikan (ZENITH_MODEL_SYNC_INTERVAL_HOURS=0).";

  let status;
  // Nothing is hardcoded, so before the first successful sync there is no list
  // at all to fall back to; say so instead of announcing a built-in one.
  if (!state?.last_success_at) status = "Belum pernah berhasil sinkron, jadi belum ada daftar model tersinkron.";
  else if (p.freeModelSync) status = `Terakhir sinkron ${formatWib(state.last_success_at)} (${state.count} model).`;
  else status = `Terakhir sinkron ${formatWib(state.last_success_at)}.`;

  const error =
    state && state.ok === 0 && state.error
      ? ` <span style="color: var(--danger);">Percobaan terakhir ${formatWib(state.last_attempt_at)} gagal: ${escapeHtml(state.error)}</span>`
      : "";
  return `<p class="hint" style="margin-bottom: 0.75rem;">${schedule} ${status}${error}</p>`;
}

/** Unique model ids a provider exposes: built-in (static or synced), imported, custom. */
export function countProviderModels(p, imported, custom) {
  const ids = new Set(getProviderModels(p).map((m) => m.id));
  for (const m of imported) ids.add(m.model_id);
  for (const m of custom) ids.add(m.model_id);
  return ids.size;
}

export function formatTokens(n) {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/** Free tier budget and ToS verdict from the Omni-style catalog, if any. */
export function freeTierPills(providerId) {
  const pills = [];
  const budget = FREE_TIER_BUDGETS[providerId];
  if (budget) pills.push(`<span class="pill">${formatTokens(budget)} token/bulan</span>`);
  const tos = FREE_TIER_TOS[providerId];
  if (tos === "avoid") pills.push(`<span class="pill pill-warning">ToS: hindari</span>`);
  else if (tos) pills.push(`<span class="pill">ToS: ${escapeHtml(tos)}</span>`);
  return pills.join("");
}

export function accountStats(list) {
  const healthy = list.filter(
    (c) => c.is_active === 1 && !isConnectionFullyCooledDown(c) && !isConnectionExhausted(c)
  ).length;
  return { total: list.length, healthy };
}

/** Up to two initials used as the fallback badge when an icon file is missing. */
export function providerInitials(name) {
  const letters = String(name || "?")
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, "")[0] || "")
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  return (letters || "?").toUpperCase();
}

/**
 * Brand icon (public/providers/<id>.png) with an initials badge behind it, so a
 * missing file degrades to text instead of a broken image.
 */
export function providerIconHtml(p, size = 32) {
  const src = getProviderIconPath(p?.id);
  const initials = escapeHtml(providerInitials(p?.name || p?.id));
  const badge = `<span class="provider-icon-fb"${src ? " style=\"display:none\"" : ""}>${initials}</span>`;
  if (!src) return `<span class="provider-icon" style="--pi:${size}px">${badge}</span>`;
  const img = `<img src="${escapeHtml(src)}" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />`;
  return `<span class="provider-icon" style="--pi:${size}px">${img}${badge}</span>`;
}

export function statusPill(p, stats, accounts = []) {
  if (p.noAuth) {
    const rot = getProxyRotationStrategy(p.id);
    if (rot !== "off") {
      const label = rot === "round_robin" ? "Rotasi" : "Acak";
      return `<span class="pill pill-success">Siap</span> <span class="pill pill-accent" title="Terhubung ke Proxy Pool (${label})"><span class="dot dot-success"></span>Proxy Pool</span>`;
    }
    const hasBound = accounts.some((a) => a.proxy_pool_id || a.proxy_url);
    if (hasBound) {
      return `<span class="pill pill-success">Siap</span> <span class="pill pill-info" title="Terikat ke Proxy">Proxy</span>`;
    }
    return `<span class="pill pill-success">Siap</span>`;
  }
  if (stats.healthy > 0) return `<span class="pill pill-success">${stats.healthy} Terhubung</span>`;
  if (stats.total > 0) return `<span class="pill pill-warning">${stats.total} tidak aktif</span>`;
  return `<span class="pill pill-muted">Belum ada akun</span>`;
}

/** Live slot usage for one account, as captured when the page was rendered. */
export function slotCell(traffic) {
  if (!traffic) return `<span class="hint">—</span>`;
  const queue = traffic.queue > 0 ? ` <span class="pill pill-warning">+${traffic.queue}</span>` : "";
  return `<span class="pill${traffic.inFlight >= traffic.cap ? " pill-warning" : ""}">${traffic.inFlight}/${traffic.cap}</span>${queue}`;
}
