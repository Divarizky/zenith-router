import { getSetting, setSetting } from "../settings.js";
import { getAccounts } from "./accounts.js";
import { isPendingAntigravityAcpAccount } from "./workers.js";
import { parseThinkingSuffix, clampThinkingLevel, sortLevels, normalizeEffort, LEVEL_ORDER } from "./thinking.js";
import { bucketForModel } from "./buckets.js";

const CATALOG_SETTING = "antigravity_acp_model_catalog";
const MAX_MODELS = 200;
const MAX_ID_LENGTH = 200;

/** accountId -> v2 catalog entry */
let cache = null;
let cacheRaw = null;

function cleanText(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH && !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null;
}

function dedupe(models) {
  const seen = new Set();
  const out = [];
  for (const model of models) {
    if (!model || !model.id) continue;
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
    if (out.length >= MAX_MODELS) break;
  }
  return out;
}

/**
 * Recursively flattens select option groups with max depth of 6.
 */
export function flattenSelectOptions(options, depth = 0) {
  const flat = [];
  if (depth >= 6 || !Array.isArray(options)) return flat;
  for (const item of options) {
    if (!item) continue;
    if (Array.isArray(item.options)) {
      flat.push(...flattenSelectOptions(item.options, depth + 1));
    } else if (Array.isArray(item.items)) {
      flat.push(...flattenSelectOptions(item.items, depth + 1));
    } else if (Array.isArray(item.models)) {
      flat.push(...flattenSelectOptions(item.models, depth + 1));
    } else if (Array.isArray(item.children)) {
      flat.push(...flattenSelectOptions(item.children, depth + 1));
    } else {
      flat.push(item);
    }
  }
  return flat;
}

function stripDisplayNameSuffix(name) {
  if (!name || typeof name !== "string") return name;
  return name
    .replace(/\s*(\((minimal|low|medium|high|xhigh|max)\)|\s*-\s*(minimal|low|medium|high|xhigh|max)|\s*-\s*thinking|\s*\(thinking\))/gi, "")
    .trim();
}

/**
 * Extracts normalized thought_level / thinking_level options and default from ACP configOptions.
 */
export function extractThoughtConfigInfo(configOptions) {
  if (!Array.isArray(configOptions)) return null;
  const thoughtOption = configOptions.find(
    (o) => o && (o.category === "thought_level" || o.category === "thinking_level" || o.id === "thought_level" || o.id === "thinking_level")
  );
  if (!thoughtOption || !Array.isArray(thoughtOption.options)) return null;
  const rawLevels = flattenSelectOptions(thoughtOption.options)
    .map((o) => cleanText(o?.value ?? o?.id))
    .filter((v) => v && LEVEL_ORDER.includes(v.toLowerCase()))
    .map((v) => v.toLowerCase());
  const levels = sortLevels(rawLevels);
  if (!levels.length) return null;
  const rawDefault = cleanText(thoughtOption.currentValue)?.toLowerCase() || null;
  const defaultLevel = rawDefault && levels.includes(rawDefault) ? rawDefault : null;
  return { levels, defaultLevel };
}

/**
 * Probes per-model thought_level configOptions inside an open ACP session by
 * switching through each model in `modelOpt.options`, then restoring the original model.
 */
export async function probeSessionPerModelThinking(client, session, { signal } = {}) {
  if (typeof client?.setConfigOption !== "function" || !session?.sessionId || !Array.isArray(session.configOptions)) {
    return null;
  }
  const modelOpt = session.configOptions.find(
    (o) => o && o.category === "model" && o.type === "select" && cleanText(o.id)
  );
  if (!modelOpt) return null;
  const modelIds = [...new Set(
    flattenSelectOptions(modelOpt.options)
      .map((opt) => cleanText(opt?.value) || cleanText(opt?.id) || cleanText(opt?.modelId))
      .filter(Boolean)
  )];
  if (!modelIds.length) return null;

  const originalModelId = cleanText(session.currentModelId) || cleanText(modelOpt.currentValue) || null;
  const perModelThinking = new Map();
  let lastSetModelId = originalModelId;

  for (const modelId of modelIds) {
    if (signal?.aborted) break;
    try {
      const res = await client.setConfigOption({
        sessionId: session.sessionId,
        configId: modelOpt.id,
        value: modelId,
      });
      lastSetModelId = modelId;
      if (Array.isArray(res?.configOptions)) {
        perModelThinking.set(modelId, extractThoughtConfigInfo(res.configOptions));
      }
    } catch {
      // One model rejecting setConfigOption must not abort probing the remaining models.
    }
  }

  if (originalModelId && lastSetModelId !== originalModelId && !signal?.aborted) {
    try {
      await client.setConfigOption({
        sessionId: session.sessionId,
        configId: modelOpt.id,
        value: originalModelId,
      });
    } catch {}
  }

  return perModelThinking.size > 0 ? perModelThinking : null;
}

/**
 * Pure function: normalizes session data into a unified v2 model catalog schema.
 * - 1 entry per base model
 * - thinkingLevels, defaultLevel, variants
 * - bucket per model
 */
export function normalizeSessionModelCatalog(
  session,
  { existingCatalog = null, syncSource = "login", syncedAt = Date.now(), groupMap = null, perModelThinking = null } = {}
) {
  if (!session || typeof session !== "object") return null;

  let configOption = null;
  const selectItems = [];
  let thinkingConfigId = null;
  let thoughtOption = null;

  if (Array.isArray(session.configOptions)) {
    configOption = session.configOptions.find((o) => o && o.category === "model" && o.type === "select" && cleanText(o.id));
    if (configOption) {
      const flattened = flattenSelectOptions(configOption.options);
      for (const opt of flattened) {
        const id = cleanText(opt?.value) || cleanText(opt?.id) || cleanText(opt?.modelId);
        if (id) {
          selectItems.push({ id, name: cleanText(opt.name) || cleanText(opt.label) || id, rawOption: opt });
        }
      }
    }

    thoughtOption = session.configOptions.find(
      (o) => o && (o.category === "thought_level" || o.category === "thinking_level" || o.id === "thought_level" || o.id === "thinking_level")
    );
    if (thoughtOption) {
      thinkingConfigId = cleanText(thoughtOption.id);
    }
  }

  const legacyItems = [];
  const legacy = session.models?.availableModels || session.availableModels || (Array.isArray(session.models) ? session.models : null);
  if (Array.isArray(legacy)) {
    const flattenedLegacy = flattenSelectOptions(legacy);
    for (const m of flattenedLegacy) {
      const id = cleanText(m?.modelId) || cleanText(m?.id) || cleanText(m?.value);
      if (id) {
        legacyItems.push({ id, name: cleanText(m.name) || cleanText(m.label) || id });
      }
    }
  }

  if (!configOption && !legacyItems.length) return null;

  const currentModelId = cleanText(session.currentModelId) || cleanText(configOption?.currentValue) || null;

  const selectIds = new Set(selectItems.map((item) => item.id));
  const rawIds = [...new Set([...selectItems.map((i) => i.id), ...legacyItems.map((i) => i.id)])];

  // Map to identify bases and variants
  // Rule: An ID is a variant of base if:
  // (a) base is in rawIds, OR
  // (b) >= 2 IDs have the same base, OR
  // (c) ID only appears in availableModels and not in select
  const suffixMatches = new Map();
  const baseCount = new Map();
  for (const id of rawIds) {
    const parsed = parseThinkingSuffix(id);
    if (parsed) {
      suffixMatches.set(id, parsed);
      baseCount.set(parsed.base, (baseCount.get(parsed.base) || 0) + 1);
    }
  }

  const isVariantOf = (id) => {
    const parsed = suffixMatches.get(id);
    if (!parsed) return null;
    const baseInRaw = rawIds.includes(parsed.base);
    const multipleBases = (baseCount.get(parsed.base) || 0) >= 2;
    const onlyInAvailable = !selectIds.has(id);
    if (baseInRaw || multipleBases || onlyInAvailable) {
      return parsed;
    }
    return null;
  };

  // Group items by base ID
  const baseGroups = new Map();

  const getOrCreateGroup = (baseId, displayName = null) => {
    if (!baseGroups.has(baseId)) {
      baseGroups.set(baseId, {
        id: baseId,
        names: displayName ? [displayName] : [],
        inSelect: false,
        variants: {},
        levels: new Set(),
      });
    }
    const group = baseGroups.get(baseId);
    if (displayName && !group.names.includes(displayName)) {
      group.names.push(displayName);
    }
    return group;
  };

  for (const item of [...selectItems, ...legacyItems]) {
    const variantInfo = isVariantOf(item.id);
    if (variantInfo) {
      const group = getOrCreateGroup(variantInfo.base, stripDisplayNameSuffix(item.name));
      group.variants[variantInfo.level] = item.id;
      group.levels.add(variantInfo.level);
    } else {
      const group = getOrCreateGroup(item.id, stripDisplayNameSuffix(item.name));
      if (selectIds.has(item.id)) {
        group.inSelect = true;
      }
    }
  }

  // Preserve learned levels from existing catalog
  const existingMap = new Map();
  if (existingCatalog?.models && Array.isArray(existingCatalog.models)) {
    for (const m of existingCatalog.models) {
      if (m && m.id) existingMap.set(m.id, m);
    }
  }

  // Extract thought levels from session thoughtOption if present
  const sessionThoughtLevels = [];
  if (thoughtOption?.options && Array.isArray(thoughtOption.options)) {
    for (const opt of thoughtOption.options) {
      const v = cleanText(opt?.value);
      if (v && LEVEL_ORDER.includes(v.toLowerCase())) {
        sessionThoughtLevels.push(v.toLowerCase());
      }
    }
  }

  const models = [];
  for (const [baseId, group] of baseGroups) {
    const existing = existingMap.get(baseId);
    const isActiveModel = currentModelId ? currentModelId === baseId : baseGroups.size === 1;
    const hasProbedEntry = perModelThinking instanceof Map && perModelThinking.has(baseId);
    let levelsSource = null;
    const combinedLevels = new Set(group.levels);
    let probedDefaultLevel = null;

    if (hasProbedEntry) {
      const probed = perModelThinking.get(baseId);
      combinedLevels.clear();
      if (probed && Array.isArray(probed.levels)) {
        for (const l of probed.levels) combinedLevels.add(l);
      }
      probedDefaultLevel = probed?.defaultLevel || null;
      levelsSource = "probe";
    } else {
      if (group.levels.size > 0) {
        levelsSource = "variants";
      }

      // Apply session thought levels only to the active model (never leak onto other models)
      if (sessionThoughtLevels.length > 0 && isActiveModel) {
        for (const l of sessionThoughtLevels) combinedLevels.add(l);
        levelsSource = "config_option";
      }

      // Preserve probed or learned levels from existing catalog when no fresh perModelThinking probe ran
      if (existing?.levelsSource === "probe" && Array.isArray(existing.thinkingLevels) && (!isActiveModel || sessionThoughtLevels.length === 0)) {
        combinedLevels.clear();
        for (const l of existing.thinkingLevels) combinedLevels.add(l);
        levelsSource = "probe";
      } else if (existing?.levelsSource === "learned" && Array.isArray(existing.thinkingLevels)) {
        for (const l of existing.thinkingLevels) combinedLevels.add(l);
        levelsSource = "learned";
      }
    }

    const thinkingLevels = sortLevels([...combinedLevels]);
    const unknownThinking =
      !hasProbedEntry &&
      existing?.levelsSource !== "probe" &&
      existing?.levelsSource !== "learned" &&
      thinkingLevels.length === 0 &&
      baseId !== currentModelId &&
      !existing?.levelsSource &&
      /^(claude|gpt|o[1-9]|o[0-9])/i.test(baseId);

    let defaultLevel = null;
    if (thinkingLevels.length > 0) {
      if (hasProbedEntry && probedDefaultLevel && thinkingLevels.includes(probedDefaultLevel)) {
        defaultLevel = probedDefaultLevel;
      } else if (!hasProbedEntry && existing?.levelsSource === "probe" && existing.defaultLevel && thinkingLevels.includes(existing.defaultLevel)) {
        defaultLevel = existing.defaultLevel;
      } else if (isActiveModel && thoughtOption?.currentValue && thinkingLevels.includes(thoughtOption.currentValue.toLowerCase())) {
        defaultLevel = thoughtOption.currentValue.toLowerCase();
      } else if (existing?.defaultLevel && thinkingLevels.includes(existing.defaultLevel)) {
        defaultLevel = existing.defaultLevel;
      } else if (thinkingLevels.includes("medium")) {
        defaultLevel = "medium";
      } else {
        defaultLevel = thinkingLevels[Math.floor(thinkingLevels.length / 2)];
      }
    }

    const selectValue = group.inSelect ? baseId : null;
    const name = group.names[0] || baseId;
    const bucket = bucketForModel(baseId, groupMap);
    const variants = Object.keys(group.variants).length > 0 ? group.variants : null;

    models.push({
      id: baseId,
      name,
      bucket,
      selectValue,
      thinkingLevels: unknownThinking ? null : thinkingLevels,
      defaultLevel,
      variants,
      levelsSource,
    });
  }

  const method = configOption ? "config_option" : "legacy";
  const configId = cleanText(configOption?.id) || null;

  return {
    version: 2,
    method,
    configId,
    thinkingConfigId,
    syncedAt,
    syncSource,
    models: dedupe(models),
  };
}

/**
 * Reads and normalizes model catalog from a session.
 */
export function parseSessionModelCatalog(session, options = {}) {
  return normalizeSessionModelCatalog(session, options);
}

function migrateV1toV2(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (entry.version === 2) return entry;

  const rawModels = Array.isArray(entry.models) ? entry.models : [];
  // Fake session format to re-normalize
  const syntheticSession = {
    configOptions: entry.configId
      ? [
          {
            id: entry.configId,
            category: "model",
            type: "select",
            options: rawModels.map((m) => ({ value: m.id, name: m.name || m.id })),
          },
        ]
      : [],
    models: {
      availableModels: rawModels.map((m) => ({ modelId: m.id, name: m.name || m.id })),
    },
  };

  const v2 = normalizeSessionModelCatalog(syntheticSession, {
    syncedAt: entry.syncedAt || Date.now(),
    syncSource: entry.syncSource || "migration",
  });
  if (v2) {
    v2.method = entry.method || v2.method;
    v2.configId = entry.configId || v2.configId;
  }
  return v2;
}

function load() {
  let raw = "{}";
  try {
    raw = getSetting(CATALOG_SETTING, "{}");
  } catch {}
  if (cache && raw === cacheRaw) return cache;
  cache = new Map();
  cacheRaw = raw;
  try {
    const parsed = JSON.parse(raw);
    for (const [id, entry] of Object.entries(parsed || {})) {
      if (!entry || typeof entry !== "object") continue;
      const v2 = entry.version === 2 ? entry : migrateV1toV2(entry);
      if (v2 && Array.isArray(v2.models)) {
        cache.set(id, v2);
      }
    }
  } catch {}
  return cache;
}

function persist() {
  cacheRaw = JSON.stringify(Object.fromEntries(cache));
  setSetting(CATALOG_SETTING, cacheRaw);
}

/** Drops entries of accounts that are no longer listed (removed accounts). */
function prune() {
  const live = new Set(getAccounts().map((a) => a.id));
  let changed = false;
  for (const id of [...load().keys()]) {
    if (!live.has(id) && !isPendingAntigravityAcpAccount(id)) {
      cache.delete(id);
      changed = true;
    }
  }
  if (changed) persist();
}

/** Stores the catalog seen in a fresh session for one account; replaces the previous one. */
export function recordAntigravityAcpAccountCatalog(accountId, session, { source = "login", groupMap = null, perModelThinking = null } = {}) {
  const existing = getAntigravityAcpAccountCatalog(accountId);
  const parsed = normalizeSessionModelCatalog(session, {
    existingCatalog: existing,
    syncSource: source,
    syncedAt: Date.now(),
    groupMap,
    perModelThinking,
  });

  if (!parsed) {
    invalidateAntigravityAcpAccountCatalog(accountId);
    return parsed;
  }
  const current = load().get(accountId);
  const stable = (value) => JSON.stringify({ ...value, syncedAt: 0 });
  if (current && stable(current) === stable(parsed)) return current;
  load().set(accountId, parsed);
  persist();
  return parsed;
}

export function invalidateAntigravityAcpAccountCatalog(accountId) {
  if (load().delete(accountId)) persist();
}

export function getAntigravityAcpAccountCatalog(accountId) {
  prune();
  return load().get(accountId) || null;
}

export function getAntigravityAcpCatalogModels(accountId) {
  const catalog = getAntigravityAcpAccountCatalog(accountId);
  return catalog?.models || [];
}

/**
 * Learns thinking options returned from session/set_config_option response.
 */
export function learnAntigravityAcpModelThinking(accountId, modelId, configOptions) {
  if (!accountId || !modelId || !Array.isArray(configOptions)) return false;
  const catalog = getAntigravityAcpAccountCatalog(accountId);
  if (!catalog || !Array.isArray(catalog.models)) return false;

  const thoughtOption = configOptions.find(
    (o) => o && (o.category === "thought_level" || o.category === "thinking_level" || o.id === "thought_level" || o.id === "thinking_level")
  );
  if (!thoughtOption || !Array.isArray(thoughtOption.options)) return false;

  const levels = thoughtOption.options
    .map((o) => cleanText(o?.value))
    .filter((v) => v && LEVEL_ORDER.includes(v.toLowerCase()))
    .map((v) => v.toLowerCase());

  if (!levels.length) return false;

  const model = catalog.models.find((m) => m.id === modelId);
  if (!model) return false;

  const combined = sortLevels(levels);
  model.thinkingLevels = combined;
  model.thinkingLevels = [...combined];
  model.levelsSource = "learned";
  if (!model.defaultLevel && combined.length > 0) {
    model.defaultLevel = thoughtOption.currentValue?.toLowerCase() || (combined.includes("medium") ? "medium" : combined[0]);
  }

  load().set(accountId, catalog);
  persist();
  return true;
}

/**
 * Resolves a model request against an account catalog or live catalog object.
 * Returns { entry, level, viaAlias } or null.
 */
export function resolveAntigravityAcpModelRequest(accountOrCatalog, requestedId, effort = null) {
  if (!accountOrCatalog || !requestedId || typeof requestedId !== "string") return null;
  const catalog = typeof accountOrCatalog === "string" ? getAntigravityAcpAccountCatalog(accountOrCatalog) : accountOrCatalog;
  if (!catalog || !Array.isArray(catalog.models)) return null;

  const reqClean = requestedId.trim();
  const normEffort = normalizeEffort(effort);

  // 1. Direct match on base model ID
  const direct = catalog.models.find((m) => m.id === reqClean);
  if (direct) {
    let level = null;
    let levelPending = false;
    if (normEffort && direct.thinkingLevels === null) {
      level = normEffort;
      levelPending = true;
    } else if (normEffort && direct.thinkingLevels?.length) {
      level = clampThinkingLevel(normEffort, direct.thinkingLevels, direct.defaultLevel);
    } else if (direct.selectValue == null && direct.variants && direct.defaultLevel) {
      level = direct.defaultLevel;
    }
    return { entry: direct, level, viaAlias: false, ...(levelPending ? { levelPending: true } : {}) };
  }

  // 2. Suffix alias check (e.g. gemini-4-hydrogen-high)
  const suffix = parseThinkingSuffix(reqClean);
  if (suffix) {
    const baseEntry = catalog.models.find((m) => m.id === suffix.base);
    if (baseEntry) {
      const targetEffort = normEffort || suffix.level;
      let level = null;
      if (baseEntry.thinkingLevels?.length) {
        level = clampThinkingLevel(targetEffort, baseEntry.thinkingLevels, baseEntry.defaultLevel);
      }
      return { entry: baseEntry, level, viaAlias: true };
    }
  }

  // 3. Variant ID match (e.g. from variants map)
  for (const entry of catalog.models) {
    if (entry.variants && typeof entry.variants === "object") {
      for (const [varLevel, varId] of Object.entries(entry.variants)) {
        if (varId === reqClean) {
          const targetEffort = normEffort || varLevel;
          const level = entry.thinkingLevels?.length ? clampThinkingLevel(targetEffort, entry.thinkingLevels, entry.defaultLevel) : null;
          return { entry, level, viaAlias: true };
        }
      }
    }
  }

  return null;
}

/** Returns accountIds whose recorded catalog contains modelId (base or variant/alias). */
export function getAntigravityAcpAccountsForModel(modelId) {
  if (!cleanText(modelId)) return [];
  prune();
  const out = [];
  for (const [accountId, entry] of load().entries()) {
    if (resolveAntigravityAcpModelRequest(entry, modelId)) {
      out.push(accountId);
    }
  }
  return out;
}

/** Union of the catalogs of enabled accounts that are still logged in. */
export function getAntigravityAcpMergedModels(isAccountUsable = () => true) {
  prune();
  const accounts = getAccounts().filter((a) => a.enabled && isAccountUsable(a.id));
  const mergedMap = new Map();

  for (const account of accounts) {
    const entry = load().get(account.id);
    if (!entry || !Array.isArray(entry.models)) continue;
    for (const m of entry.models) {
      if (!mergedMap.has(m.id)) {
        mergedMap.set(m.id, {
          ...m,
          thinkingLevels: m.thinkingLevels === null ? null : [...(m.thinkingLevels || [])],
          variants: m.variants ? { ...m.variants } : null,
        });
      } else {
        const cur = mergedMap.get(m.id);
        if (cur.thinkingLevels === null && m.thinkingLevels === null) {
          cur.thinkingLevels = null;
        } else {
          const combined = sortLevels([...(cur.thinkingLevels || []), ...(m.thinkingLevels || [])]);
          cur.thinkingLevels = combined;
        }
        if (m.variants) {
          cur.variants = { ...(cur.variants || {}), ...m.variants };
        }
        if (!cur.defaultLevel && m.defaultLevel) {
          cur.defaultLevel = m.defaultLevel;
        }
      }
    }
  }
  return [...mergedMap.values()];
}

export function resetAntigravityAcpCatalogForTests() {
  cache = null;
  cacheRaw = null;
}

export { syncProfileCatalog } from "./profiles.js";
