import {
  createCombo,
  updateCombo,
  renameCombo,
  moveComboMember,
  setComboEnabled,
  deleteCombo,
  getComboByName,
} from "../../../services/combos.js";

export async function renderCombosPage(c) {
  const query = c.req.query();
  const search = query.search ? `?${new URLSearchParams(query).toString()}` : "";
  return c.redirect(`/dashboard/providers?tab=combos${search ? "&" + search.slice(1) : ""}`);
}

export async function handleCreateCombo(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();
  const models = parseMemberLines(body.models);

  try {
    createCombo({ name, models });
  } catch (err) {
    return c.redirect(`/dashboard/providers?tab=combos&error=1&msg=${encodeURIComponent(err.message)}`);
  }

  return c.redirect("/dashboard/providers?tab=combos&created=1");
}

/** The textarea is the source of truth for the chain; blank lines are dropped. */
function parseMemberLines(raw) {
  return String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function backWithError(c, message) {
  return c.redirect(`/dashboard/providers?tab=combos&error=1&msg=${encodeURIComponent(message)}`);
}

export async function handleUpdateCombo(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();

  try {
    const strategyInput = body.strategy !== undefined ? String(body.strategy).trim() : undefined;
    const payload = {};
    if (strategyInput !== undefined && strategyInput !== "") payload.strategy = strategyInput;
    if (body.models !== undefined) payload.models = parseMemberLines(body.models);
    if (body.remove_index !== undefined && body.models === undefined) {
      const current = getComboByName(name);
      if (!current) throw new Error(`combo "${name}" tidak ada`);
      const rmIdx = Number.parseInt(String(body.remove_index), 10);
      if (!Number.isInteger(rmIdx) || rmIdx < 0 || rmIdx >= current.models.length) {
        throw new Error("indeks anggota tidak valid");
      }
      payload.models = current.models.filter((_, idx) => idx !== rmIdx);
    }
    updateCombo(name, payload);
  } catch (err) {
    return backWithError(c, err.message);
  }

  return c.redirect("/dashboard/providers?tab=combos&updated=1");
}

export async function handleReorderCombo(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();
  const direction = String(body.direction || "").trim();

  try {
    moveComboMember(name, Number.parseInt(body.index, 10), direction);
  } catch (err) {
    return backWithError(c, err.message);
  }

  return c.redirect("/dashboard/providers?tab=combos&updated=1");
}

export async function handleRenameCombo(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();
  const newName = String(body.new_name || "").trim();

  try {
    renameCombo(name, newName);
  } catch (err) {
    return backWithError(c, err.message);
  }

  return c.redirect("/dashboard/providers?tab=combos&updated=1");
}

export async function handleToggleCombo(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();

  const current = getComboByName(name);
  if (!current) return backWithError(c, `combo "${name}" tidak ada`);
  setComboEnabled(name, current.enabled !== 1);

  return c.redirect("/dashboard/providers?tab=combos&updated=1");
}

export async function handleDeleteCombo(c) {
  const body = await c.req.parseBody();
  const name = String(body.name || "").trim();

  try {
    deleteCombo(name);
  } catch (err) {
    return backWithError(c, err.message);
  }

  return c.redirect("/dashboard/providers?tab=combos&deleted=1");
}
