import { listCombos } from "../../../services/combos.js";
import { escapeHtml } from "../../html.js";
import { t, DEFAULT_LANGUAGE } from "../../i18n/index.js";
import { renderComboDetailCard, renderMasterItem } from "./cards.js";
import { comboStyles } from "./styles.js";
import { comboInteractions } from "./interactions.js";
import { comboPicker } from "./picker.js";

export function renderCombosContent(query = {}, lang = DEFAULT_LANGUAGE) {
  const currentLang = lang || DEFAULT_LANGUAGE;
  const combos = listCombos();

  const notice =
    query.created === "1"
      ? `<div class="notice notice-ok"><span>Combo berhasil dibuat.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
      : query.updated === "1"
        ? `<div class="notice notice-ok"><span>Combo berhasil diperbarui.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
        : query.deleted === "1"
          ? `<div class="notice notice-ok"><span>Combo berhasil dihapus.</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
          : query.error === "1"
            ? `<div class="notice notice-error"><span>${escapeHtml(query.msg || "Combo gagal disimpan.")}</span><button type="button" class="notice-close" onclick="this.parentElement.remove()">&times;</button></div>`
            : "";

  const selectedName = (query.selected || "").trim();
  let selectedCombo = combos.find((c) => c.name === selectedName);
  if (!selectedCombo && combos.length > 0) {
    selectedCombo = combos[0];
  }

  const masterPane = `
    <div class="combos-master-pane">
      <div class="combos-master-header">
        <h3 class="combos-section-title">Combos (${combos.length})</h3>
        <button type="button" class="btn btn-primary btn-sm" onclick="openModal('create-combo-modal')">+ ${escapeHtml(t("combos.btn_create", {}, currentLang))}</button>
      </div>
      <div class="combo-search-box">
        <input type="search" id="combo-search-input" placeholder="${escapeHtml(t("combos.combo_filter_placeholder", {}, currentLang))}" autocomplete="off" oninput="filterComboList(this.value)" />
      </div>
      <div class="combo-master-list" id="combo-master-list">
        ${combos.map((c) => renderMasterItem(c, selectedCombo && c.name === selectedCombo.name)).join("")}
        <div id="combo-search-empty" class="hint" style="display: none; padding: 0.75rem 0.5rem; text-align: center;">Tidak ada combo yang cocok.</div>
      </div>
    </div>`;

  const detailPane = `
    <div class="combos-detail-pane">
      ${
        combos.length === 0
          ? `<div class="card"><div class="empty"><p class="big">Belum ada combo</p><p>Buat combo pertama lewat tombol di atas atau form pembuatan, lalu panggil namanya seperti model biasa.</p></div></div>`
          : renderComboDetailCard(selectedCombo)
      }
    </div>`;

  const content = `
    ${notice}

    <div class="combos-layout">
      ${masterPane}
      ${detailPane}
    </div>

    <div class="modal-backdrop" id="create-combo-modal">
      <div class="modal combo-create-modal">
        <div class="modal-head" style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem;">
          <h3 style="margin: 0;">Buat Combo Baru</h3>
          <button type="button" class="btn btn-ghost btn-sm" data-close-modal="create-combo-modal">&times;</button>
        </div>
        <p class="hint" style="margin-bottom: 1rem;">
          Combo adalah rantai model lintas provider yang dipanggil dengan satu nama.
          Urutan dari atas ke bawah adalah urutan percobaan: anggota berikutnya hanya dicoba
          saat anggota di atasnya gagal karena kondisi account, rate limit, atau upstream yang sibuk.
        </p>
        <form action="/dashboard/combos/create" method="POST">
          <div class="field">
            <label for="combo-name">Nama combo</label>
            <input
              type="text"
              id="combo-name"
              name="name"
              placeholder="mis. cepat-dan-hemat"
              maxlength="64"
              required
            />
            <p class="hint">
              Hanya huruf, angka, titik, garis, dan garis bawah. Nama yang berawalan nama model
              milik provider otomatis ditolak.
            </p>
          </div>
          <div class="field">
            <label for="combo-models">Anggota rantai</label>
            <div class="combo-chain-editor">
              <button type="button" class="btn btn-ghost" data-picker-open>Pilih model…</button>
              <textarea
                id="combo-models"
                name="models"
                rows="4"
                placeholder="together/meta-llama/Llama-3-70b-chat-hf&#10;glm/glm-4-flash"
              ></textarea>
              <ul class="combo-selected"></ul>
            </div>
            <p class="hint">Satu model per baris, ditulis <code>provider/model</code>. Baris pertama adalah anggota yang dicoba lebih dulu. Baris kosong dan anggota yang sama lebih dari sekali diabaikan.</p>
          </div>
          <div class="modal-actions" style="display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 1.25rem;">
            <button type="button" class="btn btn-ghost" data-close-modal="create-combo-modal">Batal</button>
            <button type="submit" class="btn btn-primary">Buat Combo</button>
          </div>
        </form>
      </div>
    </div>

    <div class="modal-backdrop" id="model-picker-modal">
      <div class="modal combo-picker">
        <h3>${currentLang === "en" ? "Select model" : "Pilih model"}</h3>
        <input type="search" id="combo-picker-search" placeholder="${escapeHtml(t("combos.add_model_placeholder", {}, currentLang))}" autocomplete="off" />
        <div id="combo-picker-list" class="combo-picker-list"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" data-close-modal="model-picker-modal">${currentLang === "en" ? "Done" : "Selesai"}</button>
        </div>
      </div>
    </div>

${comboStyles}

${comboInteractions}

${comboPicker}
  `;

  return content;
}
