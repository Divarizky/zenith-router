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
`;
