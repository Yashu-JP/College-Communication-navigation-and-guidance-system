/* Campus map (student) and Manage campus map (staff) controllers */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var CFG = DBIT.config || {};

  function stopCardClass(active) {
    return 'stop-card w-full text-left rounded-md border p-gutter-md flex items-start gap-gutter-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ' +
      (active ? 'bg-tertiary-container border-primary' : 'bg-surface-container-lowest border-outline-variant hover:bg-tertiary-container');
  }

  /* ====================================================================== */
  /* Student: Campus 3D map                                                 */
  /* ====================================================================== */

  async function initCampusMap() {
    var auth = await H.getAuth('student');
    if (!auth) return;
    if (!window.DBITMap) return;

    var stops = window.DBITMap.ensureStops();
    var mapCtrl = null;
    var stopsEl = $('campus-stops');

    function showStop(id) {
      var stop = id ? H.findById(stops, id) : null;
      var tagEl = $('spot-tag'), titleEl = $('spot-title'), descEl = $('spot-desc');
      if (!tagEl || !titleEl || !descEl) return;
      if (!stop) {
        tagEl.textContent = 'DBIT · Kumbalagodu, Bengaluru';
        titleEl.textContent = 'Campus directory';
        descEl.textContent = 'Zoom, tilt and pan the map, or tap a stop below or a map marker for details. The library is on the ground floor of the Main Academic Block.';
      } else {
        tagEl.textContent = stop.line + ' · DBIT campus';
        titleEl.textContent = stop.name;
        descEl.textContent = stop.desc || 'No description added yet.';
      }
      if (stopsEl) {
        Array.prototype.slice.call(stopsEl.querySelectorAll('[data-stop-id]')).forEach(function (btn) {
          var active = !!stop && btn.getAttribute('data-stop-id') === stop.id;
          btn.className = stopCardClass(active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      }
    }

    function renderStopList() {
      if (!stopsEl) return;
      if (!stops.length) {
        stopsEl.innerHTML = H.emptyCard('map', 'No stops added yet',
          'Campus stops added by staff will appear here.');
        return;
      }
      stopsEl.innerHTML = stops.map(function (s) {
        return '<button type="button" data-stop-id="' + esc(s.id) + '" aria-pressed="false" class="' + stopCardClass(false) + '">' +
          '<span class="material-symbols-outlined text-title-lg text-primary shrink-0 mt-0.5" aria-hidden="true">location_on</span>' +
          '<span class="min-w-0 flex-1 flex flex-col gap-gutter-xs">' +
          '<span class="font-title text-title-md text-on-surface">' + esc(s.name) + '</span>' +
          '<span class="font-mono text-mono-sm text-primary">' + esc(s.line) + '</span>' +
          '<span class="font-body text-body-md text-on-surface-variant">' + esc(s.desc) + '</span>' +
          '</span></button>';
      }).join('');
    }

    renderStopList();
    if (stopsEl) {
      stopsEl.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-stop-id]') : null;
        if (!btn || !mapCtrl) return;
        mapCtrl.select(btn.getAttribute('data-stop-id'));
      });
    }

    try {
      mapCtrl = await window.DBITMap.mount($('campus-map'), {
        stops: stops,
        onSelect: function (id) { showStop(id); }
      });
      if (mapCtrl && mapCtrl.stops && mapCtrl.stops.length) stops = mapCtrl.stops;
    } catch (err) {
      console.error('[DBIT] map failed', err);
    }
    renderStopList();
    showStop(null);

    window.addEventListener('storage', function (ev) {
      if (ev.key !== DBIT.storageKeys.stops) return;
      stops = window.DBITMap.ensureStops();
      renderStopList();
      if (mapCtrl) mapCtrl.updateStops(stops);
      showStop(null);
    });
  }

  /* ====================================================================== */
  /* Staff: Manage campus map                                               */
  /* ====================================================================== */

  async function initAdminMap() {
    var auth = await H.getAuth('staff');
    if (!auth) return;
    if (!window.DBITMap) return;

    var stops = window.DBITMap.ensureStops();
    var mapCtrl = null;
    var editingId = null;
    var selectedStopId = null;
    var listEl = $('am-list');
    var form = $('am-form');
    var note = $('admin-map-note');

    if (note) {
      if (CFG.googleMaps && CFG.googleMaps.apiKey) note.classList.add('hidden');
      else note.classList.remove('hidden');
    }

    function baseCardClass(active) {
      return 'rounded-md border p-gutter-md flex items-start justify-between gap-gutter-md ' +
        (active ? 'bg-tertiary-container border-primary' : 'bg-surface-container border border-outline-variant');
    }

    function renderList() {
      if (!listEl) return;
      if (!stops.length) {
        listEl.innerHTML = H.emptyCard('map', 'No stops added yet',
          'Add a verified stop above to show it on the student campus map.');
        return;
      }
      listEl.innerHTML = stops.map(function (s) {
        var active = s.id === selectedStopId;
        return '<article data-stop-card="' + esc(s.id) + '" class="' + baseCardClass(active) + '">' +
          '<div class="min-w-0 flex-1">' +
          '<h3 class="font-title text-title-md text-on-surface">' + esc(s.name) + '</h3>' +
          '<p class="font-mono text-mono-sm text-primary">' + esc(s.line) + ' · ' + Number(s.lat).toFixed(5) + ', ' + Number(s.lng).toFixed(5) + '</p>' +
          '<p class="font-body text-body-md text-on-surface-variant">' + esc(s.desc) + '</p>' +
          '</div>' +
          '<div class="flex flex-col items-end gap-gutter-xs shrink-0">' +
          '<button type="button" data-action="edit-stop" data-id="' + esc(s.id) + '" class="font-label text-label-sm text-primary hover:underline">Edit</button>' +
          '<button type="button" data-action="delete-stop" data-id="' + esc(s.id) + '" class="font-label text-label-sm text-primary hover:underline">Delete</button>' +
          '</div></article>';
      }).join('');
    }

    function paintSelection() {
      if (!listEl) return;
      Array.prototype.slice.call(listEl.querySelectorAll('[data-stop-card]')).forEach(function (card) {
        var active = card.getAttribute('data-stop-card') === selectedStopId;
        card.className = baseCardClass(active);
      });
    }

    function resetForm() {
      editingId = null;
      if (form) form.reset();
      var titleEl = $('am-form-title'), submitBtn = $('am-submit'), cancelBtn = $('am-cancel');
      if (titleEl) titleEl.textContent = 'Add campus stop';
      if (submitBtn) submitBtn.textContent = 'Add stop';
      if (cancelBtn) cancelBtn.classList.add('hidden');
    }

    function beginEdit(id) {
      var stop = H.findById(stops, id);
      if (!stop || !form) return;
      editingId = id;
      $('am-name').value = stop.name;
      $('am-line').value = stop.line;
      $('am-desc').value = stop.desc;
      $('am-lat').value = stop.lat;
      $('am-lng').value = stop.lng;
      $('am-form-title').textContent = 'Edit campus stop';
      $('am-submit').textContent = 'Save changes';
      $('am-cancel').classList.remove('hidden');
      try { form.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { /* ignore */ }
      try { $('am-name').focus(); } catch (err) { /* ignore */ }
    }

    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var sesh = DBIT.getSession();
        if (!sesh || sesh.user.role !== 'staff') { U.toast('Staff sign-in required.', 'error'); return; }

        var name = U.cleanText($('am-name').value, 70);
        var line = $('am-line').value;
        var desc = U.cleanText($('am-desc').value, 240);
        var lat = Number($('am-lat').value);
        var lng = Number($('am-lng').value);
        if (!name || !desc) { U.toast('Enter a stop name and description.', 'error'); return; }
        if (!isFinite(lat) || lat < -90 || lat > 90 || !isFinite(lng) || lng < -180 || lng > 180) {
          U.toast('Enter valid coordinates, e.g. 12.88190 and 77.44458.', 'error');
          return;
        }

        if (form._busy) return;
        var wasEditing = editingId;
        var savedId = wasEditing || ('stop-' + Date.now().toString(36) + '-' + U.randomHex(3));
        var payload = { name: name, line: line, desc: desc, lat: lat, lng: lng };
        form._busy = true;
        try {
          var saved;
          if (wasEditing) {
            saved = await DBIT.api.update('stops', wasEditing, payload);
          } else {
            payload.id = savedId;
            saved = await DBIT.api.create('stops', payload);
          }
          if (saved && saved.id) savedId = saved.id;
        } catch (err) {
          U.toast(err.message || 'Could not save stop.', 'error');
          return;
        } finally {
          form._busy = false;
        }

        stops = window.DBITMap.ensureStops();
        resetForm();
        selectedStopId = savedId;
        renderList();
        if (mapCtrl) {
          mapCtrl.updateStops(stops);
          if (H.findById(stops, savedId)) mapCtrl.select(savedId);
        }
        U.toast(wasEditing ? 'Stop updated on the campus map.' : 'Stop added to the campus map.', 'success');
      });
    }

    if (listEl) {
      listEl.addEventListener('click', async function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
        if (!btn) return;
        var action = btn.getAttribute('data-action');
        var id = btn.getAttribute('data-id');
        if (action === 'edit-stop') { beginEdit(id); return; }
        if (action === 'delete-stop') {
          var stop = H.findById(stops, id);
          if (!stop) return;
          if (!window.confirm('Remove "' + stop.name + '" from the campus map?')) return;
          try {
            await DBIT.api.remove('stops', id);
          } catch (err) {
            U.toast(err.message || 'Could not remove stop.', 'error');
            return;
          }
          stops = window.DBITMap.ensureStops();
          if (editingId === id) resetForm();
          if (selectedStopId === id) selectedStopId = null;
          renderList();
          if (mapCtrl) {
            mapCtrl.updateStops(stops);
            if (selectedStopId) mapCtrl.select(selectedStopId);
          }
          U.toast('Stop removed from the campus map.', 'success');
        }
      });
    }

    var cancelBtn = $('am-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', resetForm);

    renderList();
    try {
      mapCtrl = await window.DBITMap.mount($('admin-map'), {
        stops: stops,
        onSelect: function (id) {
          selectedStopId = id || null;
          paintSelection();
        }
      });
      if (mapCtrl && mapCtrl.stops) stops = mapCtrl.stops;
    } catch (err) {
      console.error('[DBIT] admin map failed', err);
    }
    renderList();
    paintSelection();

    window.addEventListener('storage', function (ev) {
      if (ev.key !== DBIT.storageKeys.stops) return;
      stops = window.DBITMap.ensureStops();
      if (!H.findById(stops, selectedStopId)) selectedStopId = null;
      renderList();
      if (mapCtrl) mapCtrl.updateStops(stops);
    });
  }

  H.onReady(function () {
    var file = H.pageFile();
    if (file === 'campusmap.html') initCampusMap();
    else if (file === 'adminmap.html') initAdminMap();
  });
})();
