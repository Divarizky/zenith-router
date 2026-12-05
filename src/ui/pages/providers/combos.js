import { syncManagedCombos } from "../../../services/managedCombos.js";

/**
 * Rebuild the managed combos after a manual catalog change. Probes stay off: the
 * user asked for the list to be re-read, not for every top model to be hit
 * upstream. A combo failure never blocks the redirect the dashboard waits for.
 */
export async function rebuildManagedCombos() {
  try {
    await syncManagedCombos({ probe: false });
  } catch {}
}
