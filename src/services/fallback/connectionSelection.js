import { getConnectionById, getConnections, updateConnectionLastUsed } from "../../db/index.js";
import { getProvider } from "../../providers/index.js";
import { isQuotaBlocking, isQuotaProbeDue } from "../quota.js";
import { isConnectionInCooldown } from "../auth.js";
import { effectiveAccountSlotCap, getConnectionTraffic } from "../trafficGuard.js";
import { isVirtualInCooldown } from "../accountCooldown.js";
import { resolveConnectionProxy } from "../proxyPools.js";
import { sessionPins } from "../sessionPin.js";

export function listAvailableConnections(providerId, { model = null, effort = undefined } = {}) {
  if (!providerId) return [];
  const providerDef = getProvider(providerId);
  const connections = getConnections(providerId);

  const candidates = connections.filter(
    (c) =>
      c.is_active === 1 &&
      // a grant marked dead needs a fresh login; routing it would only fail
      !c.credentials?.needs_login &&
      !isConnectionInCooldown(c, model) &&
      !isQuotaBlocking(c) &&
      // an account whose list proxy is inactive or gone is skipped
      // here and never falls back to a direct connection.
      !resolveConnectionProxy(c).blocked
  );
  // getConnections already returns the provider in priority order, so the first
  // account left after filtering is the highest-ranked one that can serve. A
  // spare is reached only while every account above it is unavailable.
  const available = candidates;

  // One account whose cached quota says spent but carries no reset time is
  // probed once per window, highest priority first. Routing skips exhausted
  // accounts, so without this an account whose quota endpoint never recovers
  // stays parked forever: no request reaches it, so nothing refreshes the cache.
  const quotaProbe = connections.find(
    (c) =>
      c !== available[0] &&
      !available.includes(c) &&
      c.is_active === 1 &&
      isQuotaProbeDue(c) &&
      !isConnectionInCooldown(c, model) &&
      !resolveConnectionProxy(c).blocked
  );
  // A probe only runs when nothing healthy can serve. Placing it ahead of a
  // healthy account would let a lower-priority, stale-cache account jump the queue.
  if (quotaProbe && available.length === 0) available.push(quotaProbe);

  if (available.length === 0 && providerDef?.noAuth) {
    if (!isVirtualInCooldown(providerId, model)) {
      available.push({
        id: null,
        provider: providerId,
        name: `${providerDef.name || providerId} (Virtual Free)`,
        auth_type: "noauth",
        credentials: {},
        proxy_url: null,
        is_active: 1,
        cooldown_until: 0,
      });
    }
  }

  return available;
}

export function getNextConnection(providerId, triedIds = [], model = null, effort = undefined) {
  const available = listAvailableConnections(providerId, { model, effort });
  for (const c of available) {
    if (!triedIds.includes(c.id)) {
      if (c.id) updateConnectionLastUsed(c.id);
      return c;
    }
  }
  return null;
}


/**
 * Menandai aliran sukses sebagai aktif pada proxy-nya selama body belum habis
 * atau dibatalkan, supaya rotasi node tidak memutusnya.
 */

function isAccountFull(connection) {
  return getConnectionTraffic(connection.id).inFlight >= effectiveAccountSlotCap(connection);
}

/**
 * When the session's pinned account is full, a sibling that still has a free slot is
 * preferred over the ordinary order, which would queue behind the full account first.
 * Returns null when every eligible sibling is full too; the caller then keeps the
 * ordinary order and the existing queue/timeout behaviour applies.
 */
function pickIdleSibling(available, triedIds, pin) {
  if (!pin) return null;
  return available.find((c) => c.id && !triedIds.includes(c.id) && !isAccountFull(c)) || null;
}

function pinnedAccountIsFull(available, pin) {
  const pinnedId = sessionPins.get(pin.providerId, pin.sessionKey, pin.model, pin.scope);
  const match = available.find((c) => c.id === pinnedId);
  return Boolean(match) && isAccountFull(match);
}

function pickPinnedConnection(available, triedIds, pin) {
  if (!pin) return null;
  const pinnedId = sessionPins.get(pin.providerId, pin.sessionKey, pin.model, pin.scope);
  if (pinnedId === null || pinnedId === undefined) return null;
  // A deleted account is not in `available`, so its stale pin falls through here and
  // expires with the TTL. The db layer cannot import services, so no delete hook is needed.
  const match = available.find((c) => c.id === pinnedId);
  // Lazy invalidation: a pin that points at a deleted account is dropped on first use.
  // A cooled-down account still exists and keeps its pin until the TTL.
  if (!match && pinnedId !== null && getConnectionById(pinnedId) === null) {
    sessionPins.drop(pin.providerId, pin.sessionKey, pin.scope);
    return null;
  }
  if (!match || triedIds.includes(match.id)) return null;
  // A full account (max_concurrent slots taken) is skipped: the session moves to a sibling
  // instead of queueing behind another conversation. The slot itself is still taken later.
  if (isAccountFull(match)) return null;
  updateConnectionLastUsed(match.id);
  return match;
}

// Plafon kiriman nyata ke upstream per request (akun + retry transport).

export { pickPinnedConnection, pinnedAccountIsFull, pickIdleSibling };
