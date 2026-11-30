import { getDb } from "../db/index.js";

/**
 * Get a setting value from SQLite
 */
export function getSetting(key, defaultValue = "") {
  try {
    const db = getDb();
    const stmt = db.prepare(`SELECT value FROM settings WHERE key = ? LIMIT 1`);
    const row = stmt.get(String(key));
    return row ? String(row.value) : defaultValue;
  } catch {
    return defaultValue;
  }
}

/**
 * Set a setting value in SQLite
 */
export function setSetting(key, value) {
  try {
    const db = getDb();
    const now = Date.now();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    stmt.run(String(key), String(value), now);
    return String(value);
  } catch (err) {
    console.error(`[zenith] Failed to set setting '${key}':`, err.message);
    return null;
  }
}

/** Remove a setting so the resolver falls back to its declared default. */
export function deleteSetting(key) {
  try {
    const db = getDb();
    db.prepare(`DELETE FROM settings WHERE key = ?`).run(String(key));
    return true;
  } catch (err) {
    console.error(`[zenith] Failed to delete setting '${key}':`, err.message);
    return false;
  }
}

const DEFAULT_SETTINGS = {
  require_api_key: "false",
  token_saver_rtk: "true",
  token_saver_caveman: "false",
  traffic_guard_enabled: "true",
  max_account_concurrency: "2",
  request_jitter_enabled: "true",
  default_fallback_model: "",
  dlp_mode: "off",
};

/**
 * Read only the settings needed by the hot request path.
 * Keeping this query narrow avoids materializing unrelated dashboard settings.
 */
export function getTokenSaverSettings() {
  const defaults = {
    token_saver_rtk: DEFAULT_SETTINGS.token_saver_rtk,
    token_saver_caveman: DEFAULT_SETTINGS.token_saver_caveman,
  };
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT key, value FROM settings
      WHERE key IN ('token_saver_rtk', 'token_saver_caveman')
    `).all();
    for (const row of rows) defaults[row.key] = String(row.value);
    return defaults;
  } catch {
    return defaults;
  }
}

/**
 * Get all settings as key-value dictionary
 */
export function getAllSettings() {
  try {
    const db = getDb();
    const rows = db.prepare(`SELECT key, value FROM settings`).all();
    const result = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      result[r.key] = r.value;
    }
    return result;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
