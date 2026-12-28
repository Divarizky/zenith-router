export const PROXIES_CLIENT_SCRIPT = `
  var currentEditPoolId = null;

  function updateBoundStatusBadge(connId, isChecked, currentPool, activePoolId) {
    var badge = document.getElementById('bound-status-' + connId);
    if (!badge) return;
    if (isChecked) {
      badge.innerHTML = '<span class="pill pill-success" style="font-size:0.72rem; padding:0.1rem 0.35rem;">terikat ke pool ini</span>';
    } else if (currentPool && Number(currentPool) !== activePoolId) {
      badge.innerHTML = '<span class="pill pill-warning" style="font-size:0.72rem; padding:0.1rem 0.35rem;">terikat ke pool lain</span>';
    } else {
      badge.innerHTML = '<span class="pill pill-ghost" style="font-size:0.72rem; padding:0.1rem 0.35rem;">langsung</span>';
    }
  }

  function openEditModal(id, name, url, isActive, kind, retryBudget, rotateUrl, maskedCred, boundAccountIds) {
    currentEditPoolId = Number(id);
    var idEl = document.getElementById('edit-proxy-id');
    var nameEl = document.getElementById('edit-proxy-name');
    var urlEl = document.getElementById('edit-proxy-url');
    var kindEl = document.getElementById('edit-proxy-kind');
    var budgetEl = document.getElementById('edit-proxy-budget');
    var rotUrlEl = document.getElementById('edit-proxy-rotate-url');
    var rotAuthEl = document.getElementById('edit-proxy-rotate-auth');
    if (idEl) idEl.value = id;
    if (nameEl) nameEl.value = name;
    if (urlEl) urlEl.value = url;
    if (kindEl) kindEl.value = kind || 'single';
    if (budgetEl) budgetEl.value = retryBudget || 1;
    if (rotUrlEl) rotUrlEl.value = rotateUrl || '';
    if (rotAuthEl) rotAuthEl.value = maskedCred || '';

    var boundIds = boundAccountIds;
    if (!boundIds) {
      var row = document.getElementById('proxy-row-' + id);
      if (row && row.getAttribute('data-bound-ids')) {
        try { boundIds = JSON.parse(row.getAttribute('data-bound-ids')); } catch(e) {}
      }
    }
    boundIds = boundIds || [];
    var boundSet = {};
    for (var i = 0; i < boundIds.length; i++) boundSet[boundIds[i]] = true;

    var cbs = document.querySelectorAll('.edit-bound-conn-checkbox');
    cbs.forEach(function(cb) {
      var connId = Number(cb.getAttribute('data-conn-id'));
      var currentPool = cb.getAttribute('data-current-pool');
      var isBound = Boolean(boundSet[connId] || (currentPool && Number(currentPool) === Number(id)));
      cb.checked = isBound;
      updateBoundStatusBadge(connId, isBound, currentPool, Number(id));
    });

    openModal('edit-proxy-modal');
  }

  document.addEventListener('change', function(e) {
    if (e.target && e.target.classList && e.target.classList.contains('edit-bound-conn-checkbox')) {
      var cb = e.target;
      var connId = Number(cb.getAttribute('data-conn-id'));
      var currentPool = cb.getAttribute('data-current-pool');
      updateBoundStatusBadge(connId, cb.checked, currentPool, currentEditPoolId);
    }
  });

  document.addEventListener('click', function(e) {
    if (e.target && e.target.id === 'edit-select-all-bound') {
      var cbs = document.querySelectorAll('.edit-bound-conn-checkbox');
      cbs.forEach(function(cb) {
        cb.checked = true;
        var connId = Number(cb.getAttribute('data-conn-id'));
        var currentPool = cb.getAttribute('data-current-pool');
        updateBoundStatusBadge(connId, true, currentPool, currentEditPoolId);
      });
    } else if (e.target && e.target.id === 'edit-deselect-all-bound') {
      var cbs = document.querySelectorAll('.edit-bound-conn-checkbox');
      cbs.forEach(function(cb) {
        cb.checked = false;
        var connId = Number(cb.getAttribute('data-conn-id'));
        var currentPool = cb.getAttribute('data-current-pool');
        updateBoundStatusBadge(connId, false, currentPool, currentEditPoolId);
      });
    }
  });

  (function initProxyStatusPolling() {
    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function applyPoolStatus(pool, nowMs) {
      var id = pool.id;
      var warpEl = document.querySelector('[data-proxy-warp="' + id + '"]');
      if (warpEl && pool.warpReadiness) {
        var wr = pool.warpReadiness;
        var st = wr.state || 'unknown';
        warpEl.className = 'pill ' + (st === 'ready' ? 'pill-success' : st === 'recovering' ? 'pill-accent' : st === 'degraded' ? 'pill-warning' : '');
        warpEl.title = st === 'degraded' && wr.lastError ? ('WARP degraded: ' + wr.lastError) : 'Status koneksi node WARP secara real-time';
        var html = 'WARP: ' + esc(st);
        if (st === 'degraded' && wr.lastError) html += ' &middot; ' + esc(wr.lastError);
        if (wr.ipv6Prefix64) html += ' &middot; <code>' + esc(wr.ipv6Prefix64) + '</code>';
        warpEl.innerHTML = html;
      }

      var exhEl = document.querySelector('[data-proxy-exhausted="' + id + '"]');
      if (exhEl) {
        var ex = pool.exhaustedState;
        if (ex && ex.until > nowMs) {
          var rem = Math.max(1, Math.ceil((ex.until - nowMs) / 1000));
          var srcLabel = ex.source === 'retry-after' ? 'Retry-After' : (ex.source === 'warp-cooldown' ? 'cooldown 45s' : 'reset UTC');
          exhEl.style.display = '';
          exhEl.innerHTML = 'kuota cooldown (' + rem + 's &middot; ' + esc(srcLabel) + ')';
        } else {
          exhEl.style.display = 'none';
          exhEl.innerHTML = '';
        }
      }

      var egressEl = document.querySelector('[data-proxy-egress="' + id + '"]');
      if (egressEl && pool.egressIp) {
        egressEl.innerHTML = 'Exit IP: <code>' + esc(pool.egressIp) + '</code>';
      }
    }

    var inFlight = false;
    function pollProxyStatus() {
      if (inFlight || document.hidden) return;
      inFlight = true;
      fetch('/api/proxies/status', { headers: { 'Accept': 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data || !Array.isArray(data.pools)) return;
          var nowMs = Number(data.now) || Date.now();
          for (var i = 0; i < data.pools.length; i++) {
            applyPoolStatus(data.pools[i], nowMs);
          }
        })
        .catch(function () {})
        .finally(function () { inFlight = false; });
    }

    var timer = setInterval(pollProxyStatus, 5000);
    var onVis = function () { if (!document.hidden) pollProxyStatus(); };
    document.addEventListener('visibilitychange', onVis);
    if (window.__zrSwapCleanups) {
      window.__zrSwapCleanups.push(function () {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onVis);
      });
    }
  })();
`;
