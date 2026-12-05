import { addConnection, deleteConnection, moveConnection, getConnectionById, updateConnection, getProxyPoolById, createCustomProvider, deleteCustomProvider } from "../../../db/index.js";
import { getProvider } from "../../../providers/index.js";
import { addCustomModel, deleteCustomModel, disableModels, enableModels, clearImportedModels, deleteImportedModels } from "../../../services/modelOverrides.js";
import { importProviderModels } from "../../../services/modelImport.js";
import { syncFreeModels, refreshProviderCatalog } from "../../../services/modelSync.js";
import { testConnection } from "../../../services/testConnection.js";
import { validateProxyAddress, setProxyRotationStrategy } from "../../../services/proxyPools.js";
import { setSetting, deleteSetting } from "../../../services/settings.js";
import { setAntigravityAcpEnabled } from "../../../services/antigravityAcp/profiles.js";
import { providerUrl, backTo } from "./helpers.js";
import { REFRESHABLE, usesLogin } from "./oauth.js";
import { rebuildManagedCombos } from "./combos.js";

/** Manual paste: an API key, or a token the provider's login would normally produce. */
export async function handleAddAccount(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || "").trim());
  const name = String(body.name || "").trim() || `${provider?.name || "Provider"} Account`;
  const secret = String(body.api_key || "").trim();
  const refreshToken = String(body.refresh_token || "").trim();
  const proxy_url = body.proxy_url ? String(body.proxy_url).trim() : "";
  // Form baru memakai proxy_choice; form lama (zrCopyAccount) hanya mengirim proxy_url.
  const choice = body.proxy_choice !== undefined ? String(body.proxy_choice) : null;
  let proxy_pool_id = null;
  let manualUrl = "";
  if (choice === null || choice === "manual") {
    manualUrl = proxy_url;
  } else if (choice.startsWith("pool:")) {
    proxy_pool_id = Number(choice.slice(5)) || null;
  }
  // choice "" (koneksi langsung) mengabaikan proxy_url yang ikut terkirim.
  const proxyError = manualUrl ? validateProxyAddress(manualUrl) : null;
  const poolMissing = proxy_pool_id && !getProxyPoolById(proxy_pool_id);

  if (proxyError || poolMissing) return c.redirect(`${backTo(body.provider)}?notice=proxy_invalid`);

  if (provider && !provider.noAuth && secret) {
    // Anthropic console keys are plain API keys (x-api-key), not OAuth tokens.
    const oauth = usesLogin(provider) && !(provider.id === "claude" && secret.startsWith("sk-ant-api"));
    let credentials = { api_key: secret };
    if (oauth && provider.id === "github" && /^gh[oup]_/.test(secret)) {
      // A GitHub token only mints Copilot tokens; expiry 1 makes the gateway mint one before the first request.
      credentials = { github_token: secret, access_token: "", expires_at: 1 };
    } else if (oauth) {
      credentials = { access_token: secret };
      if (refreshToken && REFRESHABLE.has(provider.id)) credentials.refresh_token = refreshToken;
    }
    addConnection({
      provider: provider.id,
      name,
      auth_type: oauth ? "oauth" : "apikey",
      credentials,
      proxy_url: manualUrl || null,
      proxy_pool_id,
    });
    return c.redirect(`${backTo(body.provider)}?notice=account_added`);
  }
  return c.redirect(backTo(body.provider));
}

export async function handleSetAccountProxy(c) {
  const body = await c.req.parseBody();
  const id = Number(body.id);
  const provider = String(body.provider || "");
  if (!getConnectionById(id)) return c.redirect(backTo(provider));

  const choice = String(body.proxy_choice || "");
  if (choice.startsWith("pool:")) {
    const pool = getProxyPoolById(Number(choice.slice(5)));
    if (!pool) return c.redirect(`${backTo(provider)}?notice=proxy_invalid`);
    // Alamat manual dipertahankan; prioritas daftar membuatnya tidak berpengaruh.
    updateConnection(id, { proxy_pool_id: pool.id });
    return c.redirect(`${backTo(provider)}?notice=proxy_updated`);
  }
  if (choice === "manual") {
    const manual = String(body.proxy_url || "").trim();
    if (validateProxyAddress(manual)) return c.redirect(`${backTo(provider)}?notice=proxy_invalid`);
    updateConnection(id, { proxy_pool_id: null, proxy_url: manual });
    return c.redirect(`${backTo(provider)}?notice=proxy_updated`);
  }
  updateConnection(id, { proxy_pool_id: null, proxy_url: null });
  return c.redirect(`${backTo(provider)}?notice=proxy_updated`);
}

export async function handleSetProxyRotation(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || "").trim());
  if (!provider || !provider.noAuth) return c.redirect("/dashboard/providers");

  if (provider.id === "opencode" && body.egress_policy !== undefined) {
    const policy = String(body.egress_policy);
    const raw = String(body.pool_ids || "").trim();
    const ids = raw ? raw.split(",").map((part) => Number(part.trim())) : [];
    if (!["legacy", "direct", "prefer", "require"].includes(policy) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0 || !getProxyPoolById(id))) return c.redirect(`${backTo(provider.id)}?notice=rotation_invalid`);
    setSetting("opencode_proxy_pool_ids", JSON.stringify([...new Set(ids)]));
    setSetting("opencode_egress_policy", policy);
    return c.redirect(`${backTo(provider.id)}?notice=rotation_updated`);
  }
  const strategy = String(body.strategy || "");
  if (strategy === "off" || strategy === "round_robin" || strategy === "random") {
    setProxyRotationStrategy(provider.id, strategy);
    return c.redirect(`${backTo(provider.id)}?notice=rotation_updated`);
  }
  return c.redirect(`${backTo(provider.id)}?notice=rotation_invalid`);
}

export async function handleSaveAntigravityAcp(c) {
  const body = await c.req.parseBody();
  const wantsEnabled = body.enabled === "true";
  if (!setAntigravityAcpEnabled(wantsEnabled)) return c.redirect(`${backTo("antigravity")}?notice=acp_invalid`);
  return c.redirect(`${backTo("antigravity")}?notice=acp_saved`);
}

export async function handleSetProviderConcurrency(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || "").trim());
  if (!provider || (provider.noAuth && provider.accountSource !== "acp")) return c.redirect("/dashboard/providers");

  const raw = String(body.concurrency ?? "").trim();
  const key = `provider_concurrency:${provider.id}`;
  if (!raw) {
    deleteSetting(key);
    return c.redirect(`${backTo(provider.id)}?notice=concurrency_updated`);
  }

  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 10) {
    return c.redirect(`${backTo(provider.id)}?notice=concurrency_invalid`);
  }
  setSetting(key, String(value));
  return c.redirect(`${backTo(provider.id)}?notice=concurrency_updated`);
}

export async function handleMoveAccount(c) {
  const body = await c.req.parseBody();
  const id = Number(body.id);
  const direction = String(body.direction || "");
  // Redirect by the account's own provider: the form field is only a hint and
  // must not decide which provider page the user lands on.
  const connection = id ? getConnectionById(id) : null;
  if (!connection) return c.redirect(backTo(body.provider));
  const moved = moveConnection(id, direction);
  return c.redirect(moved ? `${backTo(connection.provider)}?notice=account_moved` : backTo(connection.provider));
}

export async function handleDeleteAccount(c) {
  const body = await c.req.parseBody();
  const id = Number(body.id);
  if (id) {
    const connection = getConnectionById(id);
    deleteConnection(id);
  }
  return c.redirect(`${backTo(body.provider)}?notice=account_deleted`);
}

export async function handleAddCustomModel(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || ""));
  const modelId = String(body.model_id || "").trim();
  if (provider && modelId) {
    addCustomModel({ provider: provider.id, model_id: modelId, name: String(body.name || "").trim() || null });
    return c.redirect(`${backTo(body.provider)}?notice=custom_added`);
  }
  return c.redirect(backTo(body.provider));
}

export async function handleDeleteCustomModel(c) {
  const body = await c.req.parseBody();
  const id = Number(body.id);
  if (id) deleteCustomModel(id);
  return c.redirect(`${backTo(body.provider)}?notice=custom_deleted`);
}

export async function handleTestConnection(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || ""));
  if (!provider) return c.redirect("/dashboard/providers");

  const connectionId = Number(body.id);
  const connection = connectionId ? getConnectionById(connectionId) : null;

  const result = await testConnection(provider.id, { connection });
  if (result.ok) {
    const msgParam = result.details ? `&msg=${encodeURIComponent(result.details)}` : "";
    return c.redirect(`${backTo(provider.id)}?notice=test_ok${msgParam}`);
  }

  const errParam = encodeURIComponent(result.error || "koneksi gagal");
  return c.redirect(`${backTo(provider.id)}?notice=test_fail&msg=${errParam}`);
}

export async function handleImportModels(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || ""));
  if (!provider) return c.redirect("/dashboard/providers");

  const mode = body.mode === "free" ? "free" : "all";
  const result = await importProviderModels(provider.id, mode);
  // Imported rows are candidates for the managed combos, so rebuild before redirect.
  if (result.code === "imported") await rebuildManagedCombos();
  const params = new URLSearchParams({ import: result.code, count: String(result.count) });
  if (result.status) params.set("status", String(result.status));
  return c.redirect(`${providerUrl(provider.id)}?${params}`);
}

export async function handleDeleteImported(c) {
  const body = await c.req.parseBody({ all: true });
  const provider = getProvider(String([].concat(body.provider || "")[0]));
  if (!provider) return c.redirect("/dashboard/providers");

  const ids = [].concat(body.model_ids || []).map((v) => String(v)).filter(Boolean);
  const removed = ids.length > 0 ? deleteImportedModels(provider.id, ids) : 0;
  return c.redirect(`${providerUrl(provider.id)}?import=deleted&count=${removed}`);
}

export async function handleSyncFreeModels(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || ""));
  if (!provider) return c.redirect("/dashboard/providers");

  const result = provider.freeModelSync ? await syncFreeModels(provider.id) : await refreshProviderCatalog(provider.id);
  // The combo lists are built from the available models, so a fresh catalog has to
  // be reflected before the redirect lands on the page that reads them.
  if (result.code === "synced" || result.code === "refreshed") await rebuildManagedCombos();
  // A catalog-only refresh reports what it retired; a free sync reports its list.
  const count = provider.freeModelSync ? result.count || 0 : result.retired || 0;
  const params = new URLSearchParams({ sync: result.code, count: String(count) });
  if (result.retired > 0) params.set("retired", String(result.retired));
  if (result.status) params.set("status", String(result.status));
  return c.redirect(`${providerUrl(provider.id)}?${params}`);
}

export async function handleClearImported(c) {
  const body = await c.req.parseBody();
  const provider = getProvider(String(body.provider || ""));
  if (!provider) return c.redirect("/dashboard/providers");
  clearImportedModels(provider.id);
  return c.redirect(`${providerUrl(provider.id)}?import=cleared`);
}

export async function handleDisableModel(c) {
  const body = await c.req.parseBody({ all: true });
  const provider = getProvider(String([].concat(body.provider || "")[0]));
  if (!provider) return c.redirect("/dashboard/providers");

  const ids = [].concat(body.model_ids || body.model_id || []).map((v) => String(v)).filter(Boolean);
  const count = ids.length > 0 ? disableModels(provider.id, ids) : 0;
  const countParam = ids.length > 1 ? `&count=${ids.length}` : "";
  return c.redirect(`${backTo(provider.id)}?notice=model_disabled${countParam}`);
}

export async function handleEnableModel(c) {
  const body = await c.req.parseBody({ all: true });
  const provider = getProvider(String([].concat(body.provider || "")[0]));
  if (!provider) return c.redirect("/dashboard/providers");

  const ids = [].concat(body.model_ids || body.model_id || []).map((v) => String(v)).filter(Boolean);
  const count = ids.length > 0 ? enableModels(provider.id, ids) : 0;
  const countParam = ids.length > 1 ? `&count=${ids.length}` : "";
  return c.redirect(`${backTo(provider.id)}?notice=model_enabled${countParam}`);
}

export async function handleAddCustomProvider(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();
  const prefix = String(body.prefix || "").trim().toLowerCase();
  const baseUrl = String(body.base_url || "").trim();
  const apiType = String(body.api_type || "openai").trim().toLowerCase();
  const customHeaders = String(body.custom_headers || "").trim();

  if (!name || !prefix || !baseUrl) {
    return c.redirect("/dashboard/providers?notice=custom_provider_invalid");
  }

  // Cek apakah prefix sudah dipakai oleh provider statis atau custom lain
  const existing = getProvider(prefix);
  if (existing) {
    return c.redirect("/dashboard/providers?notice=custom_provider_conflict");
  }

  try {
    let headersObj = {};
    if (customHeaders) {
      try {
        headersObj = JSON.parse(customHeaders);
      } catch {
        // jika bukan JSON valid, abaikan
      }
    }

    const created = createCustomProvider({
      id: `cp_${prefix}`,
      name,
      prefix,
      baseUrl,
      apiType: apiType === "claude" ? "claude" : "openai",
      customHeaders: headersObj,
    });

    if (!created) {
      return c.redirect("/dashboard/providers?notice=custom_provider_invalid");
    }

    return c.redirect(`/dashboard/providers/${encodeURIComponent(created.id)}?notice=custom_provider_added`);
  } catch (err) {
    return c.redirect("/dashboard/providers?notice=custom_provider_invalid");
  }
}

export async function handleDeleteCustomProvider(c) {
  const body = await c.req.parseBody();
  const providerId = String(body.provider || "").trim();
  const provider = getProvider(providerId);

  if (!provider || !provider.isCustom) {
    return c.redirect("/dashboard/providers");
  }

  deleteCustomProvider(provider.id);
  return c.redirect("/dashboard/providers?notice=custom_provider_deleted");
}
