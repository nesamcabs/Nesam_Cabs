// The live map itself, shared by both platforms: LiveMap.web runs it directly in the app's page (so touch, pinch, wheel and
// mouse reach the map like any other part of the app), LiveMap (Android / iOS) runs it inside a WebView (mapHtml.ts).
// It is kept as plain browser JavaScript in a string because the phone build cannot read a function's source (Hermes).
//
//   window.__nesamMapEngine(L, host, config, send) → { update(data), destroy() }
//
// What it does: tiles, the duty area, order pins, and the driver's own position, which glides between GPS readings. On a
// "follow" map the camera stays on the car, centred in the part of the map not covered by the app's panels (data.inset);
// dragging the map stops the following ({ type: 'follow', on: false }) until the app asks for it again with a new fitKey.
// Leaflet 1.9.4 comes from unpkg, pinned by its published integrity hashes.

export const LEAFLET = {
  js: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  jsIntegrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
  css: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  cssIntegrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
} as const;

const FONT = "-apple-system,Roboto,'Segoe UI',Arial,sans-serif";

/** Every rule is scoped to .nxmap, so none can reach the rest of the app. */
export const MAP_CSS = `
.nxmap{position:relative;width:100%;height:100%;overflow:hidden;background:#EEF0F3;isolation:isolate;--nx-top:0px;--nx-bottom:0px;font-family:${FONT};-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
.nxmap .nx-canvas{position:absolute;top:0;right:0;bottom:0;left:0;touch-action:none}
.nxmap .leaflet-container{background:#EEF0F3;font-family:${FONT}}
.nxmap .leaflet-top{top:var(--nx-top);transition:top .2s ease}
.nxmap .leaflet-bottom{bottom:var(--nx-bottom);transition:bottom .2s ease}
.nxmap .leaflet-control-attribution{font-size:9px;opacity:.8}
.nxmap .nx-pin{box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:50%;font-weight:700;font-size:11px;line-height:1;box-shadow:0 2px 6px rgba(22,32,51,.28);border:2px solid #fff}
.nxmap .nx-pin.order{width:28px;height:28px;background:#fff;color:#D82035;border:2px solid #D82035}
.nxmap .nx-pin.order.sel{width:34px;height:34px;background:#D82035;color:#fff;border-color:#fff;font-size:12px}
.nxmap .nx-pin.pickup{width:30px;height:30px;background:#167A50;color:#fff}
.nxmap .nx-pin.drop{width:30px;height:30px;background:#171B24;color:#fff}
.nxmap .nx-pin.next{width:28px;height:28px;background:#946000;color:#fff}
.nxmap .nx-pin.approx{border-style:dashed}
.nxmap .nx-heat{position:absolute;transform:translate(-50%,-50%);white-space:nowrap;padding:5px 11px;border-radius:999px;background:#fff;color:#171B24;font-size:12px;font-weight:700;border:1.5px solid #fff;box-shadow:0 2px 8px rgba(22,32,51,.22)}
.nxmap .nx-heat.very{border-color:#E31E24}
.nxmap .nx-heat.sel{background:#E31E24;border-color:#E31E24;color:#fff}
.nxmap .nx-me{width:16px;height:16px;border-radius:50%;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 7px rgba(37,99,235,.18),0 1px 4px rgba(0,0,0,.3)}
.nxmap .nx-car{position:relative;width:64px;height:64px;display:flex;align-items:center;justify-content:center}
.nxmap .nx-halo{position:absolute;top:2px;right:2px;bottom:2px;left:2px;border-radius:50%;background:rgba(227,30,36,.13);border:1px solid rgba(227,30,36,.2);animation:nx-pulse 2.4s ease-out infinite}
.nxmap .nx-beam{display:none;position:absolute;top:0;right:0;bottom:0;left:0;transition:transform .5s ease}
.nxmap .nx-beam:after{content:'';position:absolute;top:1px;left:50%;margin-left:-8px;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:13px solid #E31E24;filter:drop-shadow(0 1px 2px rgba(22,32,51,.3))}
.nxmap .nx-disc{position:relative;width:38px;height:38px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 12px rgba(22,32,51,.32)}
@keyframes nx-pulse{0%{transform:scale(.7);opacity:1}100%{transform:scale(1.12);opacity:.3}}
.nxmap.plain .leaflet-tile-pane{filter:saturate(.82) brightness(1.02)}
.nxmap.plain .leaflet-top.leaflet-right .leaflet-control-zoom{margin:14px 14px 0 0;border:0;border-radius:14px;overflow:hidden;box-shadow:0 4px 16px rgba(22,32,51,.18)}
.nxmap.plain .leaflet-control-zoom a{width:44px;height:44px;line-height:43px;font-size:22px;color:#171B24;background:#fff;border-bottom-color:#EEF0F4}
.nxmap.plain .leaflet-control-zoom a.leaflet-disabled{color:#B4BAC4}
.nxmap .nx-fit{position:absolute;z-index:1000;left:10px;bottom:calc(10px + var(--nx-bottom));height:40px;padding:0 14px;border-radius:10px;border:1px solid #E7EAF0;background:#fff;color:#171B24;font:600 12px ${FONT};box-shadow:0 2px 8px rgba(22,32,51,.12);cursor:pointer}
.nxmap.plain .nx-fit{display:none}
.nxmap .nx-tiles{display:none;position:absolute;z-index:1100;top:calc(var(--nx-top) + 12px);left:12px;right:70px;align-items:center;justify-content:space-between;gap:10px;padding:8px 8px 8px 12px;border-radius:12px;background:#171B24;color:#fff;font-size:12px;font-weight:600;box-shadow:0 4px 14px rgba(22,32,51,.25)}
.nxmap .nx-tiles.on{display:flex}
.nxmap .nx-tiles button{flex-shrink:0;height:32px;padding:0 12px;border:0;border-radius:8px;background:#fff;color:#171B24;font:700 12px ${FONT};cursor:pointer}
.nxmap .leaflet-tooltip{font-size:11.5px;font-weight:600;color:#171B24;border-radius:7px;border:1px solid #E7EAF0;box-shadow:0 2px 8px rgba(22,32,51,.12)}
`;

export const MAP_ENGINE_JS = String.raw`
window.__nesamMapEngine = function (L, host, config, send) {
  var CAR = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#E31E24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 2-5h10l2 5m-16 9V9h18v8H3Zm2 0v3m14-3v3M6 13h2m8 0h2"/></svg>';
  host.className = 'nxmap';
  host.innerHTML = '<div class="nx-canvas"></div><button type="button" class="nx-fit">Recentre</button><div class="nx-tiles" role="status"><span>The map is not loading. Check your internet.</span><button type="button">Retry</button></div>';
  var canvas = host.querySelector('.nx-canvas'), fitButton = host.querySelector('.nx-fit'), tilesBox = host.querySelector('.nx-tiles');
  var map = L.map(canvas, { zoomControl: false, attributionControl: true, zoomSnap: 0.5, wheelPxPerZoomLevel: 90 }).setView([config.view.lat, config.view.lng], 12);
  if (map.attributionControl) map.attributionControl.setPrefix(false);
  L.control.zoom({ position: 'topright' }).addTo(map);
  var alive = true, failures = 0;
  var tiles = L.tileLayer(config.tileUrl, { maxZoom: 19, attribution: config.attribution, keepBuffer: 4 }).addTo(map);
  tiles.on('tileload', function () { failures = 0; tilesBox.className = 'nx-tiles'; });
  tiles.on('tileerror', function () { failures += 1; if (failures >= 4) tilesBox.className = 'nx-tiles on'; });
  function reload() { failures = 0; tilesBox.className = 'nx-tiles'; tiles.redraw(); }
  tilesBox.querySelector('button').onclick = reload;
  window.addEventListener('online', reload);

  var pins = L.layerGroup().addTo(map);
  var data = null, lastFit = null, lastPins = '', following = false, zooming = false, needsFit = false;
  var me = null, meKind = '', ring = null, tween = 0;

  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function inset() { var i = (data && data.inset) || {}; return { top: i.top || 0, bottom: i.bottom || 0 }; }
  function shown() { return host.offsetWidth > 0 && host.offsetHeight > 0; }

  // Puts a position in the middle of the uncovered part of the map.
  function centreOn(at, zoom, animate) {
    var i = inset(), point = map.project(at, zoom).add([0, (i.bottom - i.top) / 2]);
    map.setView(map.unproject(point, zoom), zoom, animate ? { animate: true, duration: 0.8 } : { animate: false });
  }
  function recentre(animate) {
    if (alive && following && data && data.me && !zooming && shown()) centreOn([data.me.lat, data.me.lng], map.getZoom(), animate);
  }
  // While following, pinch, wheel and double tap zoom about the centre, so the car stays where it is.
  function setFollowing(on) {
    var mode = on ? 'center' : true;
    map.options.scrollWheelZoom = mode;
    map.options.touchZoom = mode;
    map.options.doubleClickZoom = mode;
    if (on === following) return;
    following = on;
    send({ type: 'follow', on: on });
  }
  map.on('dragstart', function () { if (following) setFollowing(false); });
  map.on('zoomstart', function () { zooming = true; });
  map.on('zoomend', function () { zooming = false; if (following) setTimeout(function () { recentre(true); }, 0); });
  // A place picker is told the point under the centre (where the app draws its pin) whenever the map comes to rest.
  map.on('moveend', function () { if (alive && data && data.pick) { var c = map.getCenter(); send({ type: 'centre', lat: c.lat, lng: c.lng }); } });

  function points() {
    var list = [];
    if (data.me) list.push([data.me.lat, data.me.lng]);
    data.markers.forEach(function (m) { list.push([m.lat, m.lng]); });
    (data.heat || []).forEach(function (h) { list.push([h.lat, h.lng]); });
    // A road may bend outside the box of its two ends.
    (data.lines || []).forEach(function (l) { if (l.path) list = list.concat(l.path); });
    return list;
  }
  function fit() {
    if (!data) return;
    // A hidden map has no size to frame anything in: it is framed when it is shown.
    if (!shown()) { needsFit = true; return; }
    needsFit = false;
    map.invalidateSize({ animate: false });
    if (data.follow && data.me) { centreOn([data.me.lat, data.me.lng], 16, false); return; }
    var list = points(), i = inset();
    if (!list.length) {
      if (data.area) centreOn([data.area.centre.lat, data.area.centre.lng], 12, false);
      else if (data.view) centreOn([data.view.lat, data.view.lng], data.view.zoom, false);
      return;
    }
    if (list.length === 1) { centreOn(list[0], 15, false); return; }
    map.fitBounds(L.latLngBounds(list), { paddingTopLeft: [46, 46 + i.top], paddingBottomRight: [46, 46 + i.bottom], maxZoom: 15, animate: false });
  }

  function size(m) { return m.kind === 'order' ? (m.selected ? 34 : 28) : (m.kind === 'next' ? 28 : 30); }
  function drawPins() {
    pins.clearLayers();
    var area = data.area;
    if (area) L.circle([area.centre.lat, area.centre.lng], { radius: area.radiusKm * 1000, color: '#D82035', weight: 1.2, opacity: 0.45, dashArray: '6 6', fillColor: '#D82035', fillOpacity: 0.035, interactive: false }).addTo(pins);
    (data.lines || []).forEach(function (l) {
      var color = l.tone === 'red' ? '#D82035' : '#171B24', from = [l.from.lat, l.from.lng];
      if (l.path && l.path.length > 1) {
        // The road: solid on a white edge. Only the last steps off it to the pin stay dashed.
        L.polyline(l.path, { color: '#fff', weight: 9, opacity: 0.95, interactive: false }).addTo(pins);
        L.polyline(l.path, { color: color, weight: 5, opacity: 1, interactive: false }).addTo(pins);
        from = l.path[l.path.length - 1];
      }
      L.polyline([from, [l.to.lat, l.to.lng]], { color: color, weight: 3, opacity: 0.7, dashArray: '7 7', interactive: false }).addTo(pins);
    });
    (data.heat || []).forEach(function (h) {
      var color = h.very ? '#E31E24' : '#F79009';
      // Three rings, each stronger than the one outside it, fade out like heat.
      [[1100, 0.12], [750, 0.16], [420, 0.22]].forEach(function (ring) {
        L.circle([h.lat, h.lng], { radius: ring[0] * (h.very ? 1 : 0.75), stroke: false, fillColor: color, fillOpacity: ring[1], interactive: false }).addTo(pins);
      });
      var tag = L.divIcon({ className: '', html: '<div class="nx-heat' + (h.very ? ' very' : '') + (h.selected ? ' sel' : '') + '">' + esc(h.label) + '</div>', iconSize: [0, 0] });
      L.marker([h.lat, h.lng], { icon: tag, zIndexOffset: h.selected ? 900 : 400, keyboard: false }).addTo(pins).on('click', function () { send({ type: 'select', id: h.id }); });
    });
    data.markers.forEach(function (m) {
      var s = size(m);
      var icon = L.divIcon({ className: '', html: '<div class="nx-pin ' + esc(m.kind) + (m.selected ? ' sel' : '') + (m.approx ? ' approx' : '') + '">' + esc(m.label || '') + '</div>', iconSize: [s, s], iconAnchor: [s / 2, s / 2] });
      var marker = L.marker([m.lat, m.lng], { icon: icon, zIndexOffset: m.selected ? 1000 : (m.kind === 'order' ? 0 : 500), keyboard: false }).addTo(pins);
      if (m.title) marker.bindTooltip(esc(m.title), { direction: 'top', offset: [0, -s / 2] });
      marker.on('click', function () { send({ type: 'select', id: m.id }); });
    });
  }

  // Moves the car smoothly to its next reading; a large jump (the first good fix) is made at once.
  function glide(to) {
    window.cancelAnimationFrame(tween);
    var from = me.getLatLng(), target = L.latLng(to);
    if (from.equals(target)) return;
    if (map.distance(from, target) > 400) { me.setLatLng(target); return; }
    var began = null;
    function step(t) {
      if (!alive || !me) return;
      if (began === null) began = t;
      var k = Math.min(1, (t - began) / 800);
      me.setLatLng([from.lat + (target.lat - from.lat) * k, from.lng + (target.lng - from.lng) * k]);
      if (k < 1) tween = window.requestAnimationFrame(step);
    }
    tween = window.requestAnimationFrame(step);
  }
  function drawMe() {
    var at = data.me, kind = data.meStyle === 'car' ? 'car' : 'dot';
    if (me && (!at || meKind !== kind)) { window.cancelAnimationFrame(tween); map.removeLayer(me); me = null; }
    if (at && !me) {
      var s = kind === 'car' ? 64 : 16;
      var html = kind === 'car' ? '<div class="nx-car"><span class="nx-halo"></span><span class="nx-beam"></span><span class="nx-disc">' + CAR + '</span></div>' : '<div class="nx-me"></div>';
      me = L.marker([at.lat, at.lng], { icon: L.divIcon({ className: '', html: html, iconSize: [s, s], iconAnchor: [s / 2, s / 2] }), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(map);
      meKind = kind;
    } else if (at) glide([at.lat, at.lng]);
    var element = me && me.getElement(), beam = element && element.querySelector('.nx-beam');
    if (beam) {
      var turned = typeof at.heading === 'number';
      beam.style.display = turned ? 'block' : 'none';
      if (turned) beam.style.transform = 'rotate(' + at.heading + 'deg)';
    }
    // How sure the phone is: a ring, once the reading is rougher than 30 m.
    var radius = at && kind === 'car' && at.accuracy > 30 ? Math.min(at.accuracy, 1500) : 0;
    if (!radius) { if (ring) { map.removeLayer(ring); ring = null; } return; }
    if (!ring) ring = L.circle([at.lat, at.lng], { radius: radius, color: '#2563EB', weight: 1, opacity: 0.35, fillColor: '#2563EB', fillOpacity: 0.07, interactive: false }).addTo(map);
    else ring.setLatLng([at.lat, at.lng]).setRadius(radius);
  }

  function update(next) {
    if (!alive) return;
    var before = data;
    data = next;
    host.className = 'nxmap' + (next.plain ? ' plain' : '');
    host.style.setProperty('--nx-top', inset().top + 'px');
    host.style.setProperty('--nx-bottom', inset().bottom + 'px');
    var key = JSON.stringify([next.markers, next.lines, next.area, next.heat]);
    if (key !== lastPins) { lastPins = key; drawPins(); }
    drawMe();
    if (next.fitKey !== lastFit) { lastFit = next.fitKey; setFollowing(!!next.follow); fit(); }
    else if (!before || JSON.stringify([before.me, before.inset]) !== JSON.stringify([next.me, next.inset])) recentre(true);
  }
  fitButton.onclick = function () { setFollowing(!!(data && data.follow)); fit(); };

  // The map follows its box: another tab and back, a rotated phone, a resized window.
  function resized() {
    if (!alive || !shown()) return;
    map.invalidateSize({ animate: false });
    if (needsFit) fit(); else recentre(false);
  }
  var observer = window.ResizeObserver ? new window.ResizeObserver(resized) : null;
  if (observer) observer.observe(host); else window.addEventListener('resize', resized);

  return {
    update: update,
    destroy: function () {
      alive = false;
      window.cancelAnimationFrame(tween);
      if (observer) observer.disconnect(); else window.removeEventListener('resize', resized);
      window.removeEventListener('online', reload);
      map.remove();
      host.innerHTML = '';
    }
  };
};
`;
