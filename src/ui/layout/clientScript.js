export const LAYOUT_HEAD_THEME_SCRIPT = `
      // Terapkan tema sebelum body dilukis supaya tidak ada kedipan tema terang.
      (function () {
        try {
          var stored = localStorage.getItem('zr-theme');
          var theme = stored === 'dark' || stored === 'light'
            ? stored
            : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
          document.documentElement.setAttribute('data-theme', theme);
        } catch (e) {}
      })();
`;

export const LAYOUT_CLIENT_SCRIPT = `
    window.addEventListener('pageshow', function(event) {
      if (event.persisted) {
        window.location.reload();
      }
    });

    // Tema gelap/terang: pilihan disimpan di localStorage dan dipakai lagi saat muat berikutnya.
    var ZR_THEME_KEY = 'zr-theme';
    function zrCurrentTheme() {
      return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    }
    function zrSyncThemeButton() {
      var btn = document.getElementById('theme-toggle');
      if (!btn) return;
      var isEn = document.documentElement.getAttribute('lang') === 'en';
      var isDark = zrCurrentTheme() === 'dark';
      var label = isDark
        ? (isEn ? 'Switch to light mode' : 'Aktifkan tema terang')
        : (isEn ? 'Switch to dark mode' : 'Aktifkan tema gelap');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
    function zrSetTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      try { localStorage.setItem(ZR_THEME_KEY, theme); } catch (e) {}
      zrSyncThemeButton();
    }
    zrSyncThemeButton();
    document.addEventListener('click', function(themeEvent) {
      var toggle = themeEvent.target.closest ? themeEvent.target.closest('#theme-toggle') : null;
      if (!toggle) return;
      zrSetTheme(zrCurrentTheme() === 'dark' ? 'light' : 'dark');
    });

    // Clean transient query parameters from the address bar after render
    if (window.location.search && /[?&](import|sync|saved|status|notice)=/.test(window.location.search)) {
      try {
        var url = new URL(window.location.href);
        ['import', 'sync', 'saved', 'status', 'notice', 'count'].forEach(function(k) { url.searchParams.delete(k); });
        var clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '');
        window.history.replaceState({}, document.title, clean);
      } catch (e) {}
    }

    function openModal(id) {
      var el = document.getElementById(id);
      if (el) el.classList.add('open');
    }
    function closeModal(id) {
      var el = document.getElementById(id);
      if (el) el.classList.remove('open');
    }
    // Delegation supaya tombol dan modal hasil swap tanpa reload tetap berfungsi.
    document.addEventListener('click', function(e) {
      var closer = e.target.closest ? e.target.closest('[data-close-modal]') : null;
      if (closer) { closeModal(closer.getAttribute('data-close-modal')); return; }
      if (e.target.classList && e.target.classList.contains('modal-backdrop')) e.target.classList.remove('open');
    });
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop.open').forEach(function(m) { m.classList.remove('open'); });
      }
    });

    // Toggle drawer sidebar untuk mobile.
    var sidebarToggle = document.querySelector ? document.querySelector('.sidebar-toggle') : null;
    var sidebarBackdrop = document.getElementById('sidebar-backdrop');
    var sidebar = document.getElementById('sidebar');
    function closeNav() {
      if (document.body && document.body.classList) document.body.classList.remove('nav-open');
      if (sidebarToggle) sidebarToggle.setAttribute('aria-expanded', 'false');
      if (sidebar) sidebar.setAttribute('aria-hidden', 'true');
    }
    function openNav() {
      if (document.body && document.body.classList) document.body.classList.add('nav-open');
      if (sidebarToggle) sidebarToggle.setAttribute('aria-expanded', 'true');
      if (sidebar) sidebar.setAttribute('aria-hidden', 'false');
      // Fokus ke link pertama di sidebar untuk aksesibilitas.
      var firstLink = sidebar && sidebar.querySelector ? sidebar.querySelector('.nav-link') : null;
      if (firstLink) setTimeout(function() { firstLink.focus(); }, 100);
    }
    if (sidebarToggle) {
      sidebarToggle.addEventListener('click', function() {
        var isOpen = document.body.classList.contains('nav-open');
        (isOpen ? closeNav : openNav)();
      });
    }
    if (sidebarBackdrop) {
      sidebarBackdrop.addEventListener('click', closeNav);
    }
    document.addEventListener('click', function(e) {
      var navLink = e.target.closest ? e.target.closest('.nav-link') : null;
      if (navLink && window.matchMedia && window.matchMedia('(max-width: 900px)').matches) closeNav();
    });
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && document.body.classList.contains('nav-open')) closeNav();
    });

    // Row selection: checkboxes share data-select-group; data-select-all toggles the group,
    // data-selected-count shows how many are checked, data-requires-selection disables until one is.
    function syncSelection(group) {
      var boxes = document.querySelectorAll('input[data-select-group="' + group + '"]');
      var n = 0;
      boxes.forEach(function(b) { if (b.checked) n++; });
      document.querySelectorAll('[data-selected-count="' + group + '"]').forEach(function(el) { el.textContent = n; });
      document.querySelectorAll('[data-requires-selection="' + group + '"]').forEach(function(el) { el.disabled = n === 0; });
      document.querySelectorAll('input[data-select-all="' + group + '"]').forEach(function(all) {
        all.checked = n > 0 && n === boxes.length;
        all.indeterminate = n > 0 && n < boxes.length;
      });
    }
    // Mode pilih baris: tabel dengan data-sync-row="models" mulai tersembunyi kolomnya;
    // tombol toggle menampilkan kolom dan mengizinkan klik baris untuk mencentang.
    function setSelectMode(table, on) {
      table.classList.toggle('select-mode-on', on);
      table.classList.toggle('select-mode-off', !on);
      var group = table.getAttribute('data-sync-row');
      document.querySelectorAll('[data-select-mode-toggle="' + group + '"]').forEach(function(btn) {
        btn.textContent = on ? 'Batalkan Pilih' : 'Pilih Model';
      });
    }
    // Inisialisasi ulang setiap kali isi <main> diganti oleh swap tanpa reload.
    function initSelectionUi() {
      document.querySelectorAll('table[data-sync-row]').forEach(function(table) {
        setSelectMode(table, false);
      });
      document.querySelectorAll('input[data-select-all]').forEach(function(all) { syncSelection(all.getAttribute('data-select-all')); });
    }
    if (window.__zrSwapInit) window.__zrSwapInit.push(initSelectionUi);
    initSelectionUi();
    document.addEventListener('click', function(clickEvent) {
      var toggle = clickEvent.target.closest ? clickEvent.target.closest('[data-select-mode-toggle]') : null;
      if (toggle) {
        var toggleGroup = toggle.getAttribute('data-select-mode-toggle');
        var toggleTable = document.querySelector('table[data-sync-row="' + toggleGroup + '"]');
        if (!toggleTable) return;
        setSelectMode(toggleTable, !toggleTable.classList.contains('select-mode-on'));
        return;
      }
      var row = clickEvent.target.closest ? clickEvent.target.closest('tr.model-row') : null;
      if (!row) return;
      var rowTable = row.closest('table');
      if (!rowTable || !rowTable.classList.contains('select-mode-on')) return;
      // Klik tombol/form/link di dalam baris bukan klik seleksi.
      if (clickEvent.target.closest('a, button, input, form, code')) return;
      var box = row.querySelector('input[data-select-group]');
      if (!box) return;
      box.checked = !box.checked;
      row.classList.toggle('is-checked', box.checked);
      syncSelection(box.getAttribute('data-select-group'));
    });
    document.addEventListener('change', function(syncEvent) {
      var t = syncEvent.target;
      if (!t.matches) return;
      if (t.matches('table[data-sync-row] input[data-select-group]')) {
        var changedRow = t.closest('tr.model-row');
        if (changedRow) changedRow.classList.toggle('is-checked', t.checked);
      }
      if (!t.matches) return;
      if (t.matches('input[data-select-all]')) {
        var group = t.getAttribute('data-select-all');
        document.querySelectorAll('input[data-select-group="' + group + '"]').forEach(function(b) { b.checked = t.checked; });
        syncSelection(group);
      } else if (t.matches('input[data-select-group]')) {
        syncSelection(t.getAttribute('data-select-group'));
      }
    });

    // Konfirmasi bersama. Pemicu: <form data-confirm="pesan"> atau tombol submit dengan
    // atribut yang sama. data-confirm-selected="field" + data-confirm-noun="label" menghitung
    // baris yang dicentang. Submit yang dibatalkan tidak dikirim ke server.
    (function () {
      var dialog = document.getElementById('zr-confirm');
      if (!dialog) return;
      var titleEl = document.getElementById('zr-confirm-title');
      var msgEl = document.getElementById('zr-confirm-msg');
      var okBtn = document.getElementById('zr-confirm-ok');
      var cancelBtn = document.getElementById('zr-confirm-cancel');
      var pending = null;

      function open(opts, onOk) {
        pending = { onOk: onOk, returnTo: document.activeElement };
        titleEl.textContent = opts.title || 'Konfirmasi';
        msgEl.textContent = opts.message || '';
        okBtn.textContent = opts.confirmLabel || 'Lanjutkan';
        okBtn.className = opts.danger === false ? 'btn btn-primary' : 'btn btn-danger';
        dialog.classList.add('open');
        // Aksi destruktif: fokus awal di Batal. Aksi biasa: fokus di tombol lanjut.
        (opts.danger === false ? okBtn : cancelBtn).focus();
      }
      function close(ok) {
        var st = pending;
        pending = null;
        dialog.classList.remove('open');
        if (st && st.returnTo && st.returnTo.focus && document.body.contains(st.returnTo)) st.returnTo.focus();
        if (ok && st) st.onOk();
      }
      window.zrConfirmOpen = open;

      okBtn.addEventListener('click', function () { close(true); });
      cancelBtn.addEventListener('click', function () { close(false); });
      dialog.addEventListener('click', function (e) { if (e.target === dialog) close(false); });
      document.addEventListener('keydown', function (e) {
        if (!pending) return;
        if (e.key === 'Escape') { e.preventDefault(); close(false); return; }
        if (e.key !== 'Tab') return;
        if (e.shiftKey && document.activeElement === cancelBtn) { e.preventDefault(); okBtn.focus(); }
        else if (!e.shiftKey && document.activeElement === okBtn) { e.preventDefault(); cancelBtn.focus(); }
      });
      document.addEventListener('focusin', function (e) {
        if (pending && !dialog.contains(e.target)) cancelBtn.focus();
      });

      document.addEventListener('submit', function (e) {
        var form = e.target;
        if (!form || form.tagName !== 'FORM') return;
        // Submit yang sudah dikonfirmasi lewat requestSubmit: biarkan zr-live menanganinya.
        if (form.zrConfirmed) { form.zrConfirmed = false; return; }
        var submitter = e.submitter || null;
        var owner = submitter && submitter.hasAttribute('data-confirm') ? submitter : form;
        var message = owner.getAttribute('data-confirm');
        var selectedField = submitter && submitter.getAttribute('data-confirm-selected');
        if (selectedField) {
          var n = 0;
          for (var i = 0; i < form.elements.length; i++) {
            var el = form.elements[i];
            if (el.name === selectedField && el.checked) n++;
          }
          if (n === 0) { e.preventDefault(); e.stopImmediatePropagation(); return; }
          message = 'Hapus ' + n + ' ' + (submitter.getAttribute('data-confirm-noun') || 'item') + '?';
        }
        if (message === null) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        open({
          title: owner.getAttribute('data-confirm-title') || 'Konfirmasi',
          message: message,
          confirmLabel: owner.getAttribute('data-confirm-ok') || 'Hapus',
          danger: true
        }, function () {
          form.zrConfirmed = true;
          if (submitter) form.requestSubmit(submitter); else form.requestSubmit();
        });
      }, true);

      // Salin kunci baru: tombol dengan data-copy-target menyalin teks elemen tersebut.
      document.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-copy-target]') : null;
        if (!btn) return;
        var src = document.getElementById(btn.getAttribute('data-copy-target'));
        if (!src || !navigator.clipboard) { btn.textContent = 'Gagal menyalin'; return; }
        navigator.clipboard.writeText(src.textContent.trim()).then(
          function () { btn.textContent = 'Tersalin'; },
          function () { btn.textContent = 'Gagal menyalin'; }
        );
      });
    })();

    // Toggle lihat/sembunyi password pada input berkait
    document.addEventListener('click', function(e) {
      var btn = e.target.closest ? e.target.closest('[data-toggle-password]') : null;
      if (!btn) return;
      var targetId = btn.getAttribute('data-toggle-password');
      var wrap = btn.closest('.input-password-wrap');
      var input = (targetId && document.getElementById(targetId)) || (wrap && wrap.querySelector('input'));
      if (!input) return;
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.classList.toggle('is-visible', show);
      btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Lihat password');
      btn.setAttribute('title', show ? 'Sembunyikan password' : 'Lihat password');
    });
    // Update badge: tanya versi terbaru sekali, 2,5 detik setelah halaman siap
    // supaya render awal tidak menunggu jaringan.
    setTimeout(function () {
      var badge = document.getElementById("update-badge");
      if (!badge) return;
      fetch("/api/version", { cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (info) {
          if (!info || !info.hasUpdate) return;
          var wrap = document.createElement("div");
          wrap.className = "update-banner";
          var label = document.createElement("span");
          label.textContent = "v" + info.latest + " tersedia";
          wrap.appendChild(label);
          if (info.url && /^https:\\/\\//.test(info.url)) {
            var link = document.createElement("a");
            link.href = info.url;
            link.target = "_blank";
            link.rel = "noreferrer";
            link.textContent = "rilis";
            wrap.appendChild(link);
          }
          if (info.upgrade && info.upgrade.mode === "auto") {
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn btn-primary";
            btn.textContent = "Upgrade";
            btn.addEventListener("click", function () { startUpgrade(info); });
            wrap.appendChild(btn);
          }
          badge.appendChild(wrap);
        })
        .catch(function () {});
    }, 2500);

    function startUpgrade(info) {
      var message = "Upgrade ke " + info.tag + "? Database akan dibackup, berkas di-checkout, lalu server restart. Lanjutkan?";
      window.zrConfirmOpen({ title: "Upgrade Zenith Router", message: message, confirmLabel: "Upgrade", danger: false }, function () { runUpgrade(info); });
    }
    function runUpgrade(info) {
      showUpgradeOverlay("Server sedang upgrade ke " + info.tag + "\u2026");
      fetch("/api/version/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "version=" + encodeURIComponent(info.tag)
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok) { waitUntilUp(info, 0); return; }
          hideUpgradeOverlay();
          window.alert("Upgrade gagal: " + (d && d.error ? d.error : "tidak diketahui"));
        })
        .catch(function () {
          // Respons bisa hilang karena proses keluar sebelum sempat terkirim;
          // anggap berjalan dan pantau saja.
          waitUntilUp(info, 0);
        });
    }

    function waitUntilUp(info, tries) {
      if (tries > 60) {
        hideUpgradeOverlay();
        window.alert("Server belum menjawab dalam 60 detik. Buka data/updater.log lalu jalankan ulang dari terminal.");
        return;
      }
      setTimeout(function () {
        fetch("/api/version", { cache: "no-store" })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.current === info.latest) { location.reload(); }
            else { waitUntilUp(info, tries + 1); }
          })
          .catch(function () { waitUntilUp(info, tries + 1); });
      }, 1000);
    }

    function showUpgradeOverlay(text) {
      var ov = document.createElement("div");
      ov.id = "upgrade-overlay";
      ov.textContent = text;
      document.body.appendChild(ov);
    }
    function hideUpgradeOverlay() {
      var ov = document.getElementById("upgrade-overlay");
      if (ov) ov.remove();
    }
`;
