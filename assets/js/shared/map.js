/*
 * 1% NEWS — Google campus map module
 * ---------------------------------------------------------------------------
 * Uses the Google Photorealistic 3D Maps JavaScript API (<gmp-map-3d>) when
 * APP_CONFIG.googleMaps.apiKey is set. Without a key (or if WebGL / the API
 * fails) it falls back to the keyless Google Maps satellite embed so the map
 * always works.
 *
 * Exposes window.DBITMap: { mount(container, options), ensureStops(), seedStops }
 */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var GM = CFG.googleMaps || {};
  var DBIT = window.DBIT;
  var SEED_FLAG = 'dbit.v1.stopsSeeded';

  /* Verified coordinates (OpenStreetMap campus geometry + official pin). */
  var DEFAULT_STOPS = [
    {
      id: 'stop-main-block',
      name: 'Main Academic Block',
      line: 'Academic',
      desc: 'Main academic block and the Dr. Raja Ramanna Centre for Knowledge Resources library on the ground floor. Classrooms and labs are located here.',
      lat: 12.881902,
      lng: 77.444583,
      seeded: true
    },
    {
      id: 'stop-central-garden',
      name: 'Central Garden',
      line: 'Student Life',
      desc: 'Central campus garden and open-air gathering space between the academic blocks.',
      lat: 12.88221,
      lng: 77.444512,
      seeded: true
    },
    {
      id: 'stop-playground',
      name: 'DBIT Playground',
      line: 'Student Life',
      desc: 'Campus sports ground and playground on the east side of the campus.',
      lat: 12.88281,
      lng: 77.445632,
      seeded: true
    },
    {
      id: 'stop-girls-hostel',
      name: 'Don Bosco Girls Hostel',
      line: 'Student Life',
      desc: 'On-campus Don Bosco Girls Hostel, near the south-east side of the campus.',
      lat: 12.881055,
      lng: 77.445639,
      seeded: true
    },
    {
      id: 'stop-bus-stop',
      name: 'Kumbalagodu Bus Stop',
      line: 'Access',
      desc: 'Nearest BMTC bus stop on Mysore Road, used by students and staff to reach the campus.',
      lat: 12.879323,
      lng: 77.445708,
      seeded: true
    }
  ];

  var LINE_LABELS = { Academic: 'Academic', 'Student Life': 'Student Life', Access: 'Access' };

  function cleanText(value, max) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  }

  function cleanLine(value) {
    return LINE_LABELS[value] ? value : 'Academic';
  }

  function normalizeStops(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var lat = Number(s.lat);
      var lng = Number(s.lng);
      if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
      var name = cleanText(s.name, 70);
      if (!name) return;
      out.push({
        id: String(s.id || ('stop-' + lat + '-' + lng)),
        name: name,
        line: cleanLine(s.line),
        desc: cleanText(s.desc, 240),
        lat: lat,
        lng: lng,
        seeded: !!s.seeded
      });
    });
    return out;
  }

  function ensureStops() {
    if (!DBIT) return normalizeStops(DEFAULT_STOPS);
    var stops = normalizeStops(DBIT.data.list('stops'));
    var seeded = false;
    try { seeded = window.localStorage.getItem(SEED_FLAG) === '1'; } catch (err) { /* ignore */ }
    if (!stops.length && !seeded) {
      DBIT.data.save('stops', DEFAULT_STOPS.map(function (s) { return Object.assign({}, s); }));
      try { window.localStorage.setItem(SEED_FLAG, '1'); } catch (err) { /* ignore */ }
      return normalizeStops(DEFAULT_STOPS);
    }
    return stops;
  }

  /* ---------------------------------------------------------------------- */
  /* 3D loader                                                              */
  /* ---------------------------------------------------------------------- */

  var googlePromise = null;

  function loadGoogle3D() {
    if (googlePromise) return googlePromise;
    googlePromise = new Promise(function (resolve, reject) {
      var key = cleanText(GM.apiKey, 200);
      if (!key) { reject(new Error('missing-api-key')); return; }
      if (window.google && window.google.maps && window.google.maps.importLibrary) {
        resolve(window.google.maps);
        return;
      }
      var callbackName = '__dbitGoogleMapsReady_' + Date.now();
      var done = false;
      var timer = window.setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('google-maps-timeout'));
      }, 12000);

      window[callbackName] = function () {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        try { delete window[callbackName]; } catch (err) { window[callbackName] = undefined; }
        if (window.google && window.google.maps) resolve(window.google.maps);
        else reject(new Error('google-maps-missing'));
      };

      var script = document.createElement('script');
      script.async = true;
      script.defer = true;
      script.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) +
        '&libraries=maps3d&loading=async&v=weekly&callback=' + callbackName;
      script.onerror = function () {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        reject(new Error('google-maps-load-error'));
      };
      document.head.appendChild(script);
    });
    return googlePromise;
  }

  function webglAvailable() {
    try {
      var canvas = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')));
    } catch (err) { return false; }
  }

  /* ---------------------------------------------------------------------- */
  /* Keyless fallback embed                                                 */
  /* ---------------------------------------------------------------------- */

  function coordText(lat, lng) {
    return Number(lat).toFixed(6) + ',' + Number(lng).toFixed(6);
  }

  function fallbackUrl(stop) {
    var center = stop ? { lat: stop.lat, lng: stop.lng } : (GM.center || CFG.college.location || { lat: 12.8822713, lng: 77.4448709 });
    var zoom = stop ? 19 : (Number(GM.fallbackZoom) || 18);
    return 'https://www.google.com/maps?q=' + encodeURIComponent(coordText(center.lat, center.lng)) +
      '&z=' + zoom + '&t=k&hl=en&output=embed';
  }

  /* ---------------------------------------------------------------------- */
  /* Mount                                                                  */
  /* ---------------------------------------------------------------------- */

  function mount(container, options) {
    options = options || {};
    var stops = normalizeStops(options.stops || []);
    var selectedId = options.selectedId || null;
    var onSelect = typeof options.onSelect === 'function' ? options.onSelect : function () {};

    container.innerHTML = '';
    container.classList.add('dbit-map-shell');
    container.classList.remove('is-fallback', 'is-expanded');

    var badge = document.createElement('div');
    badge.className = 'dbit-map-badge';
    badge.textContent = 'Loading map…';

    var expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'dbit-map-expand';
    expandBtn.setAttribute('aria-label', 'Expand map');
    expandBtn.setAttribute('aria-pressed', 'false');
    expandBtn.innerHTML = '<span class="material-symbols-outlined text-title-md" aria-hidden="true">fullscreen</span>';
    expandBtn.addEventListener('click', function () {
      var expanded = container.classList.toggle('is-expanded');
      expandBtn.setAttribute('aria-pressed', expanded ? 'true' : 'false');
      expandBtn.setAttribute('aria-label', expanded ? 'Collapse map' : 'Expand map');
      expandBtn.querySelector('span').textContent = expanded ? 'fullscreen_exit' : 'fullscreen';
    });

    var loading = document.createElement('div');
    loading.className = 'dbit-map-loading';
    loading.innerHTML = '<span class="dbit-map-spinner" aria-hidden="true"></span><span>Loading campus map…</span>';

    container.appendChild(badge);
    container.appendChild(expandBtn);
    container.appendChild(loading);

    var settled = false;
    var mode = 'loading';
    var mapEl = null;
    var frame = null;
    var markersById = {};
    var lib3d = null;

    function findStop(id) {
      for (var i = 0; i < stops.length; i++) if (stops[i].id === id) return stops[i];
      return null;
    }

    function setBadge() {
      badge.textContent = mode === '3d' ? 'Google 3D · Photorealistic' : 'Google Satellite view';
    }

    function applySelection(id, silent) {
      var stop = id ? findStop(id) : null;
      selectedId = stop ? stop.id : null;

      if (mode === '3d' && mapEl) {
        Object.keys(markersById).forEach(function (key) {
          var entry = markersById[key];
          if (entry && entry.popover) {
            try { entry.popover.open = (key === selectedId); } catch (err) { /* ignore */ }
          }
        });
        if (stop) {
          try { mapEl.center = { lat: stop.lat, lng: stop.lng, altitude: 0 }; } catch (err) { /* ignore */ }
        }
      } else if (mode === 'satellite' && frame) {
        var nextUrl = fallbackUrl(stop);
        if (frame.src !== nextUrl) frame.src = nextUrl;
      }

      if (!silent) onSelect(selectedId);
    }

    function add3dMarkers(lib) {
      Object.keys(markersById).forEach(function (key) {
        var entry = markersById[key];
        [entry.marker, entry.popover].forEach(function (el) {
          if (el && el.parentNode) { try { el.parentNode.removeChild(el); } catch (err) { /* ignore */ } }
        });
      });
      markersById = {};

      stops.forEach(function (stop) {
        var popover = new lib.PopoverElement({ open: false });
        var content = document.createElement('div');
        content.className = 'dbit-popover';
        var title = document.createElement('strong');
        title.textContent = stop.name;
        var meta = document.createElement('span');
        meta.textContent = stop.line + (stop.desc ? ' · ' + stop.desc : '');
        content.appendChild(title);
        content.appendChild(meta);
        popover.append(content);

        var marker = new lib.Marker3DInteractiveElement({
          position: { lat: stop.lat, lng: stop.lng },
          title: stop.name + ' — ' + stop.line,
          gmpPopoverTargetElement: popover
        });
        marker.addEventListener('gmp-click', function () {
          applySelection(stop.id, false);
        });

        try {
          mapEl.append(marker);
          mapEl.append(popover);
        } catch (err) { /* ignore individual marker errors */ }
        markersById[stop.id] = { marker: marker, popover: popover };
      });
    }

    function mountFallback(reason) {
      if (settled && mode === 'satellite') return;
      settled = true;
      mode = 'satellite';
      container.classList.remove('is-expanded');
      container.classList.add('is-fallback');
      container.setAttribute('data-map-mode', 'satellite');
      if (options.onMode) { try { options.onMode('satellite', reason || ''); } catch (err) { /* ignore */ } }

      if (mapEl && mapEl.parentNode) {
        try { mapEl.parentNode.removeChild(mapEl); } catch (err) { /* ignore */ }
      }
      if (frame && frame.parentNode) {
        try { frame.parentNode.removeChild(frame); } catch (err) { /* ignore */ }
      }
      markersById = {};
      mapEl = null;

      frame = document.createElement('iframe');
      frame.className = 'dbit-map-frame';
      frame.title = 'Google satellite map of DBIT campus, Kumbalagodu, Bengaluru';
      frame.loading = 'lazy';
      frame.referrerPolicy = 'no-referrer-when-downgrade';
      frame.allowFullscreen = true;
      frame.src = fallbackUrl(findStop(selectedId));
      container.insertBefore(frame, loading);
      setBadge();
    }

    return new Promise(function (resolve) {
      function finish() {
        var controller = {
          get mode() { return mode; },
          get stops() { return stops.slice(); },
          select: function (id) { applySelection(id, false); },
          clearSelection: function () { applySelection(null, true); },
          updateStops: function (nextStops) {
            stops = normalizeStops(nextStops);
            if (!findStop(selectedId)) selectedId = null;
            if (mode === '3d' && mapEl && lib3d) {
              add3dMarkers(lib3d);
              applySelection(selectedId, true);
            } else if (mode === 'satellite' && frame) {
              frame.src = fallbackUrl(findStop(selectedId));
            }
          }
        };
        resolve(controller);
      }

      if (!cleanText(GM.apiKey, 200)) { mountFallback('missing-api-key'); finish(); return; }
      if (!webglAvailable()) { mountFallback('webgl-unavailable'); finish(); return; }

      loadGoogle3D().then(function (google) {
        if (settled) return null;
        return google.maps.importLibrary('maps3d').then(function (lib) {
          if (settled) return null;
          lib3d = lib;

          var center = GM.center || (CFG.college && CFG.college.location) || { lat: 12.8822713, lng: 77.4448709 };
          var config = {
            center: { lat: Number(center.lat), lng: Number(center.lng), altitude: 0 },
            tilt: Number(GM.tilt) || 62,
            heading: Number(GM.heading) || 0,
            range: Number(GM.range) || 520,
            mode: 'HYBRID',
            gestureHandling: 'AUTO'
          };
          if (cleanText(GM.mapId, 120)) config.mapId = cleanText(GM.mapId, 120);

          var failed = false;
          try {
            mapEl = new lib.Map3DElement(config);
          } catch (err) {
            mountFallback('map-init-error');
            return false;
          }
          mapEl.setAttribute('aria-label', 'Google 3D map of DBIT campus, Kumbalagodu, Bengaluru');
          mapEl.style.width = '100%';
          mapEl.style.height = '100%';
          mapEl.addEventListener('gmp-error', function () {
            if (failed) return;
            failed = true;
            settled = false;
            mountFallback('map-error');
          });

          container.insertBefore(mapEl, loading);
          mode = '3d';
          settled = true;
          container.setAttribute('data-map-mode', '3d');
          add3dMarkers(lib);
          if (selectedId) applySelection(selectedId, true);
          loading.classList.add('is-hidden');
          setBadge();
          if (options.onMode) { try { options.onMode('3d', ''); } catch (err) { /* ignore */ } }
          return true;
        });
      }).catch(function () {
        if (mode !== '3d') mountFallback('sdk-error');
      }).then(function () {
        if (mode === 'loading') mountFallback('sdk-error');
        finish();
      });
    });
  }

  window.DBITMap = {
    mount: mount,
    ensureStops: ensureStops,
    DEFAULT_STOPS: DEFAULT_STOPS
  };
})();
