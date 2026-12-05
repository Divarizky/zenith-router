export const comboInteractions = `    <script>
    function copyCombo(btn, text) {
      var val = typeof text === "string" && text.length > 0 ? text : (btn && btn.getAttribute ? btn.getAttribute("data-copy-text") || "" : "");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(val);
      } else {
        var ta = document.createElement("textarea");
        ta.value = val;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      var orig = btn.textContent;
      btn.textContent = "Tersalin!";
      btn.classList.add("btn-copied");
      setTimeout(function () {
        btn.textContent = orig;
        btn.classList.remove("btn-copied");
      }, 1500);
    }

    function openRenameCombo() {
      var d = document.querySelector(".combo-card-details");
      if (d) {
        d.open = true;
        var inp = d.querySelector('input[name="new_name"]');
        if (inp) { inp.focus(); inp.select(); }
      }
    }

    function filterComboList(query) {
      var q = (query || "").trim().toLowerCase();
      var items = document.querySelectorAll("#combo-master-list .combo-item");
      var matched = 0;
      items.forEach(function (item) {
        var name = item.getAttribute("data-name") || "";
        var show = !q || name.indexOf(q) !== -1;
        item.style.display = show ? "flex" : "none";
        if (show) matched++;
      });
      var emptyEl = document.getElementById("combo-search-empty");
      if (emptyEl) {
        emptyEl.style.display = (matched === 0 && items.length > 0) ? "block" : "none";
      }
    }

    function filterChainMembers(input) {
      var q = (input.value || "").trim().toLowerCase();
      var rows = document.querySelectorAll(".combo-chain-matrix .combo-member");
      rows.forEach(function (row) {
        var model = (row.getAttribute("data-model") || "").toLowerCase();
        row.style.display = (!q || model.indexOf(q) !== -1) ? "flex" : "none";
      });
    }

    // Navigasi master-detail tanpa hard refresh seluruh halaman
    (function () {
      if (typeof window === "undefined" || typeof document === "undefined") return;

      function setupMasterItemClicks() {
        var masterList = document.getElementById("combo-master-list");
        var detailPane = document.querySelector ? document.querySelector(".combos-detail-pane") : null;
        if (!masterList || !detailPane) return;

        masterList.addEventListener("click", function (e) {
          var item = e.target && e.target.closest ? e.target.closest(".combo-item") : null;
          if (!item) return;

          e.preventDefault();
          var href = item.getAttribute("href");
          if (!href) return;

          // Tandai item aktif di master list secara langsung
          if (masterList.querySelectorAll) {
            masterList.querySelectorAll(".combo-item").forEach(function (el) {
              el.classList.remove("active");
            });
          }
          item.classList.add("active");

          try {
            history.pushState(null, "", href);
          } catch (_) {}

          detailPane.style.opacity = "0.5";

          fetch(href, { credentials: "same-origin" })
            .then(function (res) { return res.text(); })
            .then(function (html) {
              if (typeof DOMParser !== "undefined") {
                var parser = new DOMParser();
                var doc = parser.parseFromString(html, "text/html");
                var newDetail = doc.querySelector(".combos-detail-pane");
                if (newDetail) {
                  detailPane.innerHTML = newDetail.innerHTML;
                  if (typeof window.zrInitComboPicker === "function") {
                    window.zrInitComboPicker();
                  }
                }
              } else {
                window.location.href = href;
              }
            })
            .catch(function () {
              window.location.href = href;
            })
            .finally(function () {
              detailPane.style.opacity = "1";
            });
        });

        window.addEventListener("popstate", function () {
          var curHref = window.location.href;
          if (curHref.indexOf("tab=combos") !== -1) {
            detailPane.style.opacity = "0.5";
            fetch(curHref, { credentials: "same-origin" })
              .then(function (res) { return res.text(); })
              .then(function (html) {
                if (typeof DOMParser !== "undefined") {
                  var parser = new DOMParser();
                  var doc = parser.parseFromString(html, "text/html");
                  var newDetail = doc.querySelector(".combos-detail-pane");
                  var newMaster = doc.querySelector("#combo-master-list");
                  if (newDetail) {
                    detailPane.innerHTML = newDetail.innerHTML;
                    if (typeof window.zrInitComboPicker === "function") {
                      window.zrInitComboPicker();
                    }
                  }
                  if (newMaster && masterList) {
                    masterList.innerHTML = newMaster.innerHTML;
                  }
                }
              })
              .finally(function () {
                detailPane.style.opacity = "1";
              });
          }
        });
      }

      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setupMasterItemClicks);
      } else {
        setupMasterItemClicks();
      }
    })();
    </script>`;
