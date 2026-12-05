/**
 * Mask the password inside a proxy address for display.
 * `http://user:pass@host:port` -> `http://user:****@host:port`.
 * Addresses without a password are returned untouched, and the rest of the
 * string (scheme, user, host, port, path) is preserved exactly.
 */
export function maskProxyUrl(raw) {
  if (!raw) return raw;
  const text = String(raw);
  const m = text.match(/^(https?:\/\/)([^/]*)(.*)$/i);
  if (!m) return text;
  const authority = m[2];
  const at = authority.lastIndexOf("@");
  if (at === -1) return text;
  const userinfo = authority.slice(0, at);
  const colon = userinfo.indexOf(":");
  if (colon === -1) return text;
  return m[1] + userinfo.slice(0, colon + 1) + "****" + authority.slice(at) + m[3];
}

/**
 * Why an address cannot be stored, or null when it can.
 * Rejection reasons are user-facing Indonesian sentences.
 */
export function validateProxyAddress(raw) {
  if (!raw) return "Alamat proxy wajib diisi.";
  if (/\s/.test(raw)) return "Alamat proxy tidak boleh memuat spasi atau baris baru.";
  const lower = raw.toLowerCase();
  if (/^socks[45]?a?:\/\//.test(lower)) return "Skema SOCKS belum didukung. Gunakan http://.";
  if (!lower.startsWith("http://")) {
    // Termasuk https:// — skema lain selalu ditolak dengan menyebut skemanya.
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(lower)) {
      const scheme = raw.slice(0, raw.indexOf("://") + 3);
      return `Skema ${scheme} belum didukung. Gunakan http://.`;
    }
    return "Alamat proxy harus diawali http://.";
  }
  const rest = raw.slice("http://".length);
  if (!rest || rest.startsWith("/") || rest.startsWith("?") || rest.startsWith("#")) {
    return "Alamat proxy tidak punya host.";
  }
  try {
    const parsed = new URL(raw);
    if (!parsed.hostname) return "Alamat proxy tidak punya host.";
  } catch {
    return "Alamat proxy tidak valid.";
  }
  return null;
}


export function validateProxyKind(kind) {
  const normalized = String(kind || "single").trim().toLowerCase();
  if (normalized !== "single" && normalized !== "gateway") {
    throw new Error("Tipe proxy harus 'single' atau 'gateway'.");
  }
  return normalized;
}

export function validateRetryBudget(raw) {
  if (raw === undefined || raw === null || raw === "") return 1;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    throw new Error("Retry budget harus bilangan bulat antara 1 dan 5.");
  }
  return num;
}

export function validateRotateUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (/\s/.test(trimmed)) throw new Error("Rotate URL tidak boleh mengandung spasi.");
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Rotate URL tidak valid.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Rotate URL harus memakai skema http:// atau https://.");
  }
  if (!parsed.hostname) throw new Error("Rotate URL tidak memiliki host.");
  return trimmed;
}
