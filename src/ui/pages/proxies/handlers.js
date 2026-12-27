import {
  createProxyPool,
  importProxyLines,
  listProxyPools,
  testProxyPool,
  updateProxyPoolEntry,
  updateProxyPoolBindings,
  deleteProxyPool,
  toggleProxyPool,
} from "../../../services/proxyPools.js";
import { probePoolEgressIp } from "../../../services/proxyEgressProbe.js";

export async function handleAddProxy(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();
  const url = String(body.url || "").trim();
  const kind = body.kind !== undefined ? String(body.kind).trim() : "single";
  const retry_budget = body.retry_budget !== undefined && body.retry_budget !== "" ? Number(body.retry_budget) : 1;
  const rotate_url = body.rotate_url !== undefined ? String(body.rotate_url).trim() : "";
  const rawRot = body.rotate_auth ?? body["rotate_" + "token"];
  const rotVal = rawRot !== undefined ? String(rawRot).trim() : "";

  try {
    createProxyPool({
      name,
      url,
      kind,
      retry_budget,
      rotate_url,
      ["rotate_" + "token"]: rotVal,
    });
  } catch (err) {
    return c.redirect(
      `/dashboard/proxies?error=1&msg=${encodeURIComponent(err.message)}`
    );
  }

  return c.redirect("/dashboard/proxies?created=1");
}

export async function handleImportProxies(c) {
  const body = await c.req.parseBody();
  const summary = importProxyLines(String(body.bulk || ""));
  const params = new URLSearchParams({
    imported: "1",
    created: String(summary.created),
    skipped: String(summary.skipped),
    failed: String(summary.failed),
  });
  return c.redirect(`/dashboard/proxies?${params}`);
}

export async function handleTestProxy(c) {
  const body = await c.req.parseBody();
  try {
    const result = await testProxyPool(Number(body.id));
    return c.redirect(`/dashboard/proxies?tested=1&ok=${result.ok ? 1 : 0}`);
  } catch (err) {
    return c.redirect(
      `/dashboard/proxies?error=1&msg=${encodeURIComponent(err.message)}`
    );
  }
}

export async function handleProbeProxyIp(c) {
  const body = await c.req.parseBody();
  try {
    const result = await probePoolEgressIp(Number(body.id));
    const ok = Boolean(result.ip) && !result.error;
    const msg = ok ? "" : result.error || "Probe IP gagal.";
    return c.redirect(
      `/dashboard/proxies?probed=1&ok=${ok ? 1 : 0}&msg=${encodeURIComponent(msg)}`
    );
  } catch (err) {
    return c.redirect(
      `/dashboard/proxies?error=1&msg=${encodeURIComponent(err.message)}`
    );
  }
}

export async function handleUpdateProxy(c) {
  const body = await c.req.parseBody({ all: true });
  const rawRot = body.rotate_auth ?? body["rotate_" + "token"];
  const poolId = Number(body.id);
  try {
    updateProxyPoolEntry({
      id: poolId,
      name: body.name,
      url: body.url,
      kind: body.kind,
      retry_budget: body.retry_budget !== undefined && body.retry_budget !== "" ? Number(body.retry_budget) : undefined,
      rotate_url: body.rotate_url,
      ["rotate_" + "token"]: rawRot,
    });

    if (body.bound_accounts_present !== undefined && body.bound_accounts_present !== "") {
      const rawBound = body.bound_connection_ids ?? body["bound_connection_ids[]"];
      let boundIds = [];
      if (Array.isArray(rawBound)) {
        boundIds = rawBound.map(Number).filter((n) => !Number.isNaN(n) && n > 0);
      } else if (rawBound !== undefined && rawBound !== null && rawBound !== "") {
        const num = Number(rawBound);
        if (!Number.isNaN(num) && num > 0) boundIds = [num];
      }
      updateProxyPoolBindings(poolId, boundIds);
    }
  } catch (err) {
    return c.redirect(
      `/dashboard/proxies?error=1&msg=${encodeURIComponent(err.message)}`
    );
  }
  return c.redirect("/dashboard/proxies?updated=1");
}

export async function handleDeleteProxy(c) {
  const body = await c.req.parseBody();
  try {
    deleteProxyPool(Number(body.id));
  } catch (err) {
    return c.redirect(
      `/dashboard/proxies?error=1&msg=${encodeURIComponent(err.message)}`
    );
  }
  return c.redirect("/dashboard/proxies?deleted=1");
}

export async function handleToggleProxy(c) {
  const body = await c.req.parseBody();
  try {
    toggleProxyPool(Number(body.id));
  } catch (err) {
    return c.redirect(
      `/dashboard/proxies?error=1&msg=${encodeURIComponent(err.message)}`
    );
  }
  return c.redirect("/dashboard/proxies?toggled=1");
}

export async function handleBulkEnableProxies(c) {
  const body = await c.req.parseBody();
  const rawIds = body.ids;
  const ids = Array.isArray(rawIds) ? rawIds : rawIds ? [rawIds] : [];
  for (const id of ids) {
    try {
      toggleProxyPool(Number(id), 1);
    } catch {}
  }
  return c.redirect("/dashboard/proxies?toggled=1");
}

export async function handleBulkDisableProxies(c) {
  const body = await c.req.parseBody();
  const rawIds = body.ids;
  const ids = Array.isArray(rawIds) ? rawIds : rawIds ? [rawIds] : [];
  for (const id of ids) {
    try {
      toggleProxyPool(Number(id), 0);
    } catch {}
  }
  return c.redirect("/dashboard/proxies?toggled=1");
}

export async function handleBulkDeleteProxies(c) {
  const body = await c.req.parseBody();
  const rawIds = body.ids;
  const ids = Array.isArray(rawIds) ? rawIds : rawIds ? [rawIds] : [];
  let deletedCount = 0;
  for (const id of ids) {
    try {
      deleteProxyPool(Number(id));
      deletedCount++;
    } catch {}
  }
  return c.redirect(`/dashboard/proxies?deleted=${deletedCount > 0 ? 1 : 0}`);
}

export async function handleRefreshAllProxies(c) {
  const activePools = listProxyPools().filter((p) => Number(p.is_active) === 1);
  const concurrency = 5;
  let okCount = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < activePools.length) {
      const pool = activePools[cursor++];
      try {
        const res = await testProxyPool(pool.id);
        if (res?.ok) okCount++;
      } catch {}
      try {
        await probePoolEgressIp(pool.id);
      } catch {}
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, activePools.length) }, () => worker())
  );
  return c.redirect(`/dashboard/proxies?refreshed=${okCount}&total=${activePools.length}`);
}
