import { getProxyPools } from "../../db/index.js";
import { getSetting, setSetting } from "../settings.js";
import { getOpencodeGateState } from "../opencodeGate.js";
import { validateProxyAddress } from "./validation.js";
import { getProxyPoolExhaustedUntil, isProxyPoolExhausted } from "./signals.js";

const ROT_FIELD = "rotate_" + "token";

/**
 * Maksimal percobaan proxy dalam satu request. Tiga cukup untuk
 * menutupi satu proxy mati tanpa membuat request menggantung.
 */
export const PROXY_ROTATION_MAX_ATTEMPTS = 3;

/**
 * Posisi rotasi per provider, dipegang di memori proses: sama seperti rotasi
 * combo, kursor hanya perlu konsisten di gateway ini dan mulai lagi dari
 * proxy pertama setelah restart tidak merugikan.
 */
const proxyRotationCursors = new Map();

/** Lupa semua posisi rotasi (hook tes dan reset manual). */
export function resetProxyRotation() {
  proxyRotationCursors.clear();
}

/**
 * Strategi rotasi proxy sebuah provider: "off" (default), "round_robin", atau
 * "random". Nilai yang tidak dikenal dinormalkan ke "off".
 */
export function getProxyRotationStrategy(providerId) {
  const value = getSetting(`proxy_rotation:${providerId}`, "off");
  return value === "round_robin" || value === "random" ? value : "off";
}

export function setProxyRotationStrategy(providerId, strategy) {
  const safe = strategy === "round_robin" || strategy === "random" ? strategy : "off";
  setSetting(`proxy_rotation:${providerId}`, safe);
  return safe;
}

/**
 * Rencana proxy untuk satu request: paling banyak tiga proxy aktif yang
 * berbeda. Bergiliran dimulai dari kursor dan kursor maju satu langkah per
 * request walau percobaan sebelumnya gagal; acak mengacak urutan daftar
 * aktif. Mengembalikan daftar kosong saat strategi tidak aktif atau tidak ada
 * proxy aktif, sehingga pemanggil memakai koneksi langsung.
 */
export const PROXY_GATEWAY_MAX_ATTEMPTS = 5;

export function planProxyRotationEntries(providerId, strategy, scopedIds = null, now = Date.now()) {
  if (strategy !== "round_robin" && strategy !== "random") return [];
  const active = getProxyPools().filter((p) => Number(p.is_active) === 1
    && (!scopedIds || (scopedIds.includes(Number(p.id)) && !validateProxyAddress(p.url))));
  if (active.length === 0) return [];

  let rawOrdered;
  if (strategy === "random") {
    rawOrdered = [...active];
    for (let i = rawOrdered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rawOrdered[i], rawOrdered[j]] = [rawOrdered[j], rawOrdered[i]];
    }
  } else {
    const cursor = proxyRotationCursors.get(providerId) || 0;
    const start = cursor % active.length;
    rawOrdered = [];
    for (let i = 0; i < active.length; i++) {
      rawOrdered.push(active[(start + i) % active.length]);
    }
    proxyRotationCursors.set(providerId, (start + 1) % active.length);
  }

  // Prioritize active proxies that are NOT currently exhausted or in gate cooldown
  const isAvailable = (p) => {
    if (isProxyPoolExhausted(p.id, now) || isProxyPoolExhausted(p.url, now)) return false;
    if (providerId === "opencode" && getOpencodeGateState(p.url, now)) return false;
    return true;
  };
  const healthy = rawOrdered.filter(isAvailable);
  const coolingDown = rawOrdered.filter((p) => !isAvailable(p));
  const ordered = healthy.length > 0 ? [...healthy, ...coolingDown] : rawOrdered;

  const expanded = [];
  const hasGateway = ordered.some((p) => p.kind === "gateway");
  // OpenCode sweeps all eligible active pools in scope; other providers keep the 3-attempt cap.
  const cap = providerId === "opencode"
    ? Number.MAX_SAFE_INTEGER
    : hasGateway
      ? PROXY_GATEWAY_MAX_ATTEMPTS
      : PROXY_ROTATION_MAX_ATTEMPTS;

  for (const p of ordered) {
    const budget = p.kind === "gateway" ? Math.min(PROXY_GATEWAY_MAX_ATTEMPTS, Math.max(1, Number(p.retry_budget) || 1)) : 1;
    for (let k = 0; k < budget && expanded.length < cap; k++) {
      expanded.push({
        id: p.id,
        name: p.name,
        url: p.url,
        kind: p.kind || "single",
        retry_budget: Number(p.retry_budget) || 1,
        rotate_url: p.rotate_url || null,
        [ROT_FIELD]: p[ROT_FIELD] || null,
      });
    }
    if (expanded.length >= cap) break;
  }
  return expanded;
}

export function planProxyRotation(providerId, strategy, now = Date.now()) {
  return planProxyRotationEntries(providerId, strategy, null, now).map((entry) => entry.url);
}
