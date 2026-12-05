import { test } from "node:test";
import assert from "node:assert/strict";
import * as mod from "../src/ui/pages/providers.js";

test("providers.js facade keeps its public exports", () => {
  const expected = [
    "renderProvidersPage", "renderProviderDetailPage", "formatManualOAuthError",
    "handleAddAccount", "handleSetAccountProxy", "handleSetProxyRotation", "handleSaveAntigravityAcp",
    "handleSetProviderConcurrency", "handleMoveAccount", "handleDeleteAccount", "handleAddCustomModel",
    "handleDeleteCustomModel", "handleTestConnection", "handleImportModels", "handleDeleteImported",
    "handleSyncFreeModels", "handleClearImported", "handleDisableModel", "handleEnableModel",
    "handleAddCustomProvider", "handleDeleteCustomProvider",
  ];
  assert.deepEqual(Object.keys(mod).sort(), expected.sort());
  for (const k of expected) assert.equal(typeof mod[k], "function");
});

test("formatManualOAuthError maps manual-only errors", () => {
  assert.equal(mod.formatManualOAuthError("x", false), "x");
  assert.equal(mod.formatManualOAuthError("", false), "Gagal.");
  assert.equal(mod.formatManualOAuthError("Tidak menemukan code", true), "Masukkan kode dari Claude terlebih dahulu.");
});
