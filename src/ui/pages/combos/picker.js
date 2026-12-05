export const comboPicker = `    <script>
    (function () {
      var LOAD_FAIL = "Daftar model gagal dimuat. Model tetap bisa ditulis manual di textarea.";
      var listEl = document.getElementById("combo-picker-list");
      var searchEl = document.getElementById("combo-picker-search");
      var activeTa = null;
      var catalog = null;

      function lines(ta) {
        return ta.value.split(/\\r?\\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      }
      function writeLines(ta, arr) { ta.value = arr.join("\\n"); }

      function mutate(ta, fn) {
        var vals = lines(ta);
        fn(vals);
        writeLines(ta, vals);
        renderSelected(ta);
      }

      function mkBtn(text, title, disabled, onClick, extraClass) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "btn " + (extraClass || "btn-ghost");
        b.textContent = text;
        b.title = title;
        b.disabled = disabled;
        b.addEventListener("click", onClick);
        return b;
      }

      function capSpan(text) {
        var s = document.createElement("span");
        s.textContent = text;
        return s;
      }

      function renderSelected(ta) {
        var ul = ta.parentElement.querySelector(".combo-selected");
        if (!ul) return;
        ul.textContent = "";
        var vals = lines(ta);
        if (!vals.length) {
          var empty = document.createElement("li");
          empty.className = "cs-empty";
          empty.textContent = "Belum ada model dipilih";
          ul.appendChild(empty);
        }
        vals.forEach(function (v, i) {
          var li = document.createElement("li");
          var order = document.createElement("span");
          order.className = "cs-order";
          order.textContent = String(i + 1);
          var code = document.createElement("code");
          code.textContent = v;
          var actions = document.createElement("div");
          actions.className = "combo-selected-actions";
          actions.appendChild(mkBtn("↑", "Naikkan", i === 0, function () {
            mutate(ta, function (a) { var t = a[i - 1]; a[i - 1] = a[i]; a[i] = t; });
          }));
          actions.appendChild(mkBtn("↓", "Turunkan", i === vals.length - 1, function () {
            mutate(ta, function (a) { var t = a[i + 1]; a[i + 1] = a[i]; a[i] = t; });
          }));
          actions.appendChild(mkBtn("×", "Hapus", false, function () {
            mutate(ta, function (a) { a.splice(i, 1); });
            renderList();
          }, "btn-danger"));
          li.appendChild(order);
          li.appendChild(code);
          li.appendChild(actions);
          ul.appendChild(li);
        });
      }

      function renderList() {
        listEl.textContent = "";
        if (!catalog) { listEl.textContent = LOAD_FAIL; return; }
        var q = (searchEl.value || "").trim().toLowerCase();
        var sel = {};
        if (activeTa) lines(activeTa).forEach(function (v) { sel[v] = true; });
        var shown = 0;
        catalog.forEach(function (g) {
          var models = g.models.filter(function (m) {
            return !q || m.id.toLowerCase().indexOf(q) !== -1 ||
              g.name.toLowerCase().indexOf(q) !== -1 || g.id.toLowerCase().indexOf(q) !== -1;
          });
          if (!models.length) return;
          shown += models.length;
          var head = document.createElement("div");
          head.className = "picker-group-head";
          if (g.icon) {
            var img = document.createElement("img");
            img.src = g.icon;
            img.alt = "";
            head.appendChild(img);
          }
          var nm = document.createElement("span");
          nm.textContent = g.name;
          var cnt = document.createElement("span");
          cnt.textContent = "(" + models.length + ")";
          head.appendChild(nm);
          head.appendChild(cnt);
          listEl.appendChild(head);
          models.forEach(function (m) {
            var row = document.createElement("button");
            row.type = "button";
            row.className = "picker-row";
            var check = document.createElement("span");
            check.className = "picker-check";
            check.textContent = sel[m.id] ? "✓" : "";
            var idEl = document.createElement("code");
            idEl.textContent = m.id;
            var caps = document.createElement("span");
            caps.className = "picker-caps";
            if (m.custom) caps.appendChild(capSpan("custom"));
            if (m.capabilities && m.capabilities.vision) caps.appendChild(capSpan("vision"));
            if (m.capabilities && m.capabilities.reasoning) caps.appendChild(capSpan("reasoning"));
            if (m.context_length) {
              var ctx = document.createElement("span");
              ctx.textContent = Math.round(m.context_length / 1000) + "k";
              caps.appendChild(ctx);
            }
            row.appendChild(check);
            row.appendChild(idEl);
            row.appendChild(caps);
            row.addEventListener("click", function () { toggle(m.id); });
            listEl.appendChild(row);
          });
        });
        if (shown === 0) {
          var p = document.createElement("p");
          p.className = "hint";
          p.textContent = "Tidak ada model yang cocok.";
          listEl.appendChild(p);
        }
      }

      function toggle(id) {
        if (!activeTa) return;
        mutate(activeTa, function (a) {
          var i = a.indexOf(id);
          if (i === -1) a.push(id); else a.splice(i, 1);
        });
        renderList();
      }

      function load() {
        listEl.textContent = "Memuat daftar model…";
        fetch("/api/models", { cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            catalog = data && Array.isArray(data.providers) ? data.providers : null;
            if (!catalog && activeTa) activeTa.hidden = false;
            renderList();
          })
          .catch(function () {
            catalog = null;
            if (activeTa) activeTa.hidden = false;
            listEl.textContent = LOAD_FAIL;
          });
      }

      function open(ta) {
        activeTa = ta;
        searchEl.value = "";
        openModal("model-picker-modal");
        load();
      }

      searchEl.addEventListener("input", renderList);
      function initPicker() {
        document.querySelectorAll("[data-picker-open]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var wrap = btn.closest(".combo-chain-editor");
            var ta = wrap ? wrap.querySelector('textarea[name="models"]') : null;
            if (ta) open(ta);
          });
        });

        document.querySelectorAll(".combo-chain-editor").forEach(function (wrap) {
          var ta = wrap.querySelector('textarea[name="models"]');
          if (ta) {
            ta.hidden = true;
            renderSelected(ta);
          }
        });
      }

      initPicker();
      if (typeof window !== "undefined") {
        window.zrInitComboPicker = initPicker;
      }
    })();
    </script>`;
