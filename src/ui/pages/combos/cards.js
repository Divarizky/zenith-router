import { escapeHtml } from "../../html.js";

// The chain is ordered under fallback and rotates under round-robin.
const STRATEGY_OPTIONS = [
  { value: "fallback", label: "Urutan (fallback)" },
  { value: "round-robin", label: "Giliran (round-robin)" },
];

/** One chain row: position badge, the member, reorder buttons, and delete button. */
function renderMemberRow(name, member, index, total) {
  const isUpDisabled = index === 0;
  const isDownDisabled = index === total - 1;
  const formattedOrder = `#${String(index + 1).padStart(2, "0")}`;

  const row = `
    <div class="combo-member" data-model="${escapeHtml(member)}">
      <span class="combo-order">${formattedOrder}</span>
      <code>${escapeHtml(member)}</code>
      <div class="combo-row-actions">
        <form action="/dashboard/combos/reorder" method="POST" class="combo-move">
          <input type="hidden" name="name" value="${escapeHtml(name)}" />
          <input type="hidden" name="index" value="${index}" />
          <button type="submit" name="direction" value="up" class="btn btn-ghost btn-xs" title="Naikkan prioritas" ${
            isUpDisabled ? "disabled" : ""
          }>&uarr;</button>
          <button type="submit" name="direction" value="down" class="btn btn-ghost btn-xs" title="Turunkan prioritas" ${
            isDownDisabled ? "disabled" : ""
          }>&darr;</button>
        </form>
        <form action="/dashboard/combos/update" method="POST" class="combo-remove-member" data-confirm="Hapus model ini dari rantai?">
          <input type="hidden" name="name" value="${escapeHtml(name)}" />
          <input type="hidden" name="remove_index" value="${index}" />
          <button type="submit" class="btn btn-ghost btn-xs btn-remove" title="Hapus dari rantai">&times;</button>
        </form>
      </div>
    </div>`;
  return row;
}

/** Detail card for the currently selected combo. */
export function renderComboDetailCard(combo) {
  const name = escapeHtml(combo.name);
  const total = combo.models.length;
  const isZenith = combo.name.startsWith("zenith-");

  return `
    <div class="card combo-card">
      <span class="editorial-label">[FALLBACK CHAIN #01]</span>
      <div class="card-head combo-detail-head">
        <div class="combo-detail-title-group">
          <h3>${name}</h3>
          ${
            isZenith
              ? `<span class="pill pill-accent">MANAGED 100% FREE</span>`
              : `<span class="pill">CUSTOM</span>`
          }
        </div>
        <div class="combo-card-actions">
          ${
            combo.enabled === 1
              ? `<span class="pill pill-success">Aktif</span>`
              : `<span class="pill">Nonaktif</span>`
          }
          <form action="/dashboard/combos/toggle" method="POST">
            <input type="hidden" name="name" value="${name}" />
            <button type="submit" class="btn btn-ghost btn-sm">${combo.enabled === 1 ? "Nonaktifkan" : "Aktifkan"}</button>
          </form>
          <button type="button" class="btn btn-ghost btn-sm" onclick="openRenameCombo()" title="Ubah nama combo">Ubah Nama</button>
          <form action="/dashboard/combos/delete" method="POST"
                data-confirm="Hapus combo ini beserta definisinya?">
            <input type="hidden" name="name" value="${name}" />
            <button type="submit" class="btn btn-danger btn-sm">Hapus</button>
          </form>
        </div>
      </div>

      <div class="combo-card-row">
        <span class="combo-card-label">Strategi</span>
        <div class="combo-card-value">
          <form action="/dashboard/combos/update" method="POST">
            <input type="hidden" name="name" value="${name}" />
            <select name="strategy" class="input-select" onchange="this.form.submit()">
              ${STRATEGY_OPTIONS.map(
                (s) => `<option value="${s.value}" ${combo.strategy === s.value ? "selected" : ""}>${escapeHtml(s.label)}</option>`
              ).join("")}
            </select>
            <noscript><button type="submit" class="btn btn-ghost">Simpan</button></noscript>
          </form>
        </div>
      </div>

      <div class="combo-card-row">
        <span class="combo-card-label">Integrasi Klien</span>
        <div class="combo-card-value">
          <div class="combo-client-box">
            <code>zenith-router/${name}</code>
            <button type="button" class="btn btn-ghost btn-sm btn-copy-combo" data-copy-text="zenith-router/${name}" onclick="copyCombo(this)">Salin</button>
          </div>
        </div>
      </div>

      <div class="combo-card-row">
        <span class="combo-card-label">Rantai (${total})</span>
        <div class="combo-card-value z-dashed">
          ${
            total > 5
              ? `<div class="combo-chain-search-wrap">
                   <input type="search" class="combo-chain-search" placeholder="Cari dalam rantai model (${total} model)…" autocomplete="off" oninput="filterChainMembers(this)" />
                 </div>`
              : ""
          }
          <div class="combo-chain-matrix">
            ${
              total === 0
                ? `<span class="hint">Belum ada anggota</span>`
                : combo.models.map((m, i) => renderMemberRow(combo.name, m, i, total)).join("")
            }
          </div>
        </div>
      </div>

      <details class="combo-card-details">
        <summary class="hint">Edit</summary>
        <form action="/dashboard/combos/rename" method="POST" class="combo-rename-form">
          <input type="hidden" name="name" value="${name}" />
          <input type="text" name="new_name" value="${name}" maxlength="64" required />
          <button type="submit" class="btn btn-ghost">Simpan nama</button>
        </form>
        <form action="/dashboard/combos/update" method="POST" class="combo-edit-chain">
          <input type="hidden" name="name" value="${name}" />
          <input type="hidden" name="strategy" value="${escapeHtml(combo.strategy)}" />
          <div class="combo-chain-editor">
            <button type="button" class="btn btn-ghost" data-picker-open>+ Tambah Model dari Picker</button>
            <textarea name="models" rows="${Math.max(3, total)}">${escapeHtml(combo.models.join("\n"))}</textarea>
            <ul class="combo-selected"></ul>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" style="margin-top: 0.5rem;">Simpan rantai</button>
        </form>
      </details>
    </div>`;
}

/** Master sidebar list item. */
export function renderMasterItem(combo, isSelected) {
  const name = escapeHtml(combo.name);
  const isZenith = combo.name.startsWith("zenith-");
  const count = combo.models.length;
  const strat = combo.strategy === "round-robin" ? "Round-robin" : "Fallback";
  const firstModel = combo.models[0] || "Belum ada model";

  return `
    <a href="/dashboard/providers?tab=combos&selected=${encodeURIComponent(combo.name)}"
       class="combo-item ${isSelected ? "active" : ""}"
       data-name="${escapeHtml(combo.name.toLowerCase())}">
      <div class="combo-item-top">
        <div class="combo-item-title-wrap">
          ${isZenith ? `<span class="combo-zenith-badge" title="Managed 100% Free">Z</span>` : ""}
          <strong class="combo-item-name" title="${name}">${name}</strong>
        </div>
        ${
          combo.enabled === 1
            ? `<span class="pill pill-success pill-xs">Aktif</span>`
            : `<span class="pill pill-xs">Nonaktif</span>`
        }
      </div>
      <div class="combo-item-meta">
        <span class="combo-item-count">${count} model</span>
        <span class="combo-item-dot">&bull;</span>
        <span class="combo-item-strat">${strat}</span>
      </div>
      <div class="combo-item-priority">
        <span class="combo-p1-label">#1:</span>
        <code class="combo-p1-name" title="${escapeHtml(firstModel)}">${escapeHtml(firstModel)}</code>
      </div>
    </a>`;
}
