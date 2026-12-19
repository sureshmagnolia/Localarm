// Leaflet + free OpenStreetMap tiles inside a WebView. No API key needed.
// RN -> map: window.update({ me, alarms:[{id,lat,lng,radius,name,state,order}], route, draft, fit, focus })
// map -> RN: {type:'ready'} {type:'longpress',lat,lng} {type:'marker',id}
export const MAP_HTML = `<!DOCTYPE html>
<html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css">
<script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html,body,#map{height:100%;margin:0;background:#e8eef0;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
  .me{width:16px;height:16px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-shadow:0 0 0 2px rgba(26,115,232,.35)}
  .pin{width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center}
  .pin span{transform:rotate(45deg);color:#fff;font:bold 13px sans-serif}
  .lbl{background:rgba(255,255,255,.9);border:none;box-shadow:0 1px 3px rgba(0,0,0,.3);font:600 11px sans-serif;padding:1px 5px;border-radius:6px}
  .leaflet-control-attribution{font-size:9px!important;background:rgba(255,255,255,.6)!important}
  .err{position:absolute;top:40%;left:0;right:0;text-align:center;font:14px sans-serif;color:#555}
  .ring{position:absolute;width:70px;height:70px;margin:-35px 0 0 -35px;border-radius:50%;border:3px solid #E8A400;pointer-events:none;animation:grow .6s ease-out forwards}
  @keyframes grow{from{transform:scale(.2);opacity:1}to{transform:scale(1);opacity:0}}
</style></head>
<body><div id="map"></div>
<script>
  function send(o){ window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
  if (typeof L === 'undefined') {
    document.body.innerHTML = '<div class="err">Map needs internet to load.<br>Alarms still work.</div>';
    send({type:'error'});
  } else {
  var map = L.map('map', {zoomControl:false, attributionControl:false}).setView([10.85, 76.27], 7);
  L.control.attribution({position:'topright', prefix:false}).addTo(map);

  // ---- free tile servers with automatic fallback ----
  var OSM_ATTR = '&copy; OpenStreetMap contributors';
  var layers = {
    'Standard': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: OSM_ATTR}),
    'Humanitarian': L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {maxZoom: 19, subdomains: 'abc', attribution: OSM_ATTR + ', HOT, OSM France'}),
    'Terrain': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {maxZoom: 17, subdomains: 'abc', attribution: OSM_ATTR + ', OpenTopoMap (CC-BY-SA)'})
  };
  var order = ['Standard', 'Humanitarian', 'Terrain'], cur = 0, errs = 0, loaded = 0;
  function useLayer(i) {
    map.eachLayer(function(l){ if (l instanceof L.TileLayer) map.removeLayer(l); });
    cur = i; errs = 0; loaded = 0;
    layers[order[i]].addTo(map);
  }
  order.forEach(function(name, i){
    layers[name].on('tileerror', function(){
      errs++;
      if (i === cur && errs >= 6 && loaded === 0 && cur < order.length - 1) useLayer(cur + 1);
    });
    layers[name].on('tileload', function(){ if (i === cur) loaded++; });
  });
  useLayer(0);
  L.control.layers(layers, null, {position:'topright'}).addTo(map);
  var padBottom = 220;

  // ---- press-and-hold to mark a place ----
  var holdTimer = null, start = null, el = map.getContainer();
  function cancelHold(){ if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } }
  el.addEventListener('touchstart', function(e){
    if (e.touches.length !== 1) { cancelHold(); return; }
    var t = e.touches[0]; start = {x:t.clientX, y:t.clientY};
    cancelHold();
    holdTimer = setTimeout(function(){
      holdTimer = null;
      var r = el.getBoundingClientRect();
      var ll = map.containerPointToLatLng([start.x - r.left, start.y - r.top]);
      var fx = document.createElement('div'); fx.className = 'ring';
      fx.style.left = start.x + 'px'; fx.style.top = start.y + 'px';
      document.body.appendChild(fx); setTimeout(function(){ fx.remove(); }, 700);
      send({type:'longpress', lat: ll.lat, lng: ll.lng});
    }, 550);
  }, {passive:true});
  el.addEventListener('touchmove', function(e){
    if (!start || !holdTimer) return;
    var t = e.touches[0];
    if (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10) cancelHold();
  }, {passive:true});
  el.addEventListener('touchend', cancelHold, {passive:true});
  el.addEventListener('touchcancel', cancelHold, {passive:true});
  el.addEventListener('contextmenu', function(e){ e.preventDefault(); });

  // ---- drawing ----
  var COLORS = {current:'#0E7C66', queued:'#E8A400', idle:'#8a8f98', draft:'#B3261E'};
  var meMarker = null, group = L.layerGroup().addTo(map), routeLine = null, draftMarker = null, centered = false;

  function pinIcon(color, text){
    return L.divIcon({className:'', iconSize:[28,28], iconAnchor:[14,28],
      html:'<div class="pin" style="background:'+color+'"><span>'+(text||'')+'</span></div>'});
  }

  window.update = function(s){
    if (s.padBottom) padBottom = s.padBottom;
    if (s.topInset != null) {
      var tops = document.querySelectorAll('.leaflet-top');
      for (var k = 0; k < tops.length; k++) tops[k].style.marginTop = s.topInset + 'px';
    }
    if (s.me) {
      var ll = [s.me.lat, s.me.lng];
      if (!meMarker) meMarker = L.marker(ll, {interactive:false, icon: L.divIcon({className:'', html:'<div class="me"></div>', iconSize:[22,22], iconAnchor:[11,11]})}).addTo(map);
      else meMarker.setLatLng(ll);
      if (!centered && !s.fit) { map.setView(ll, 13); centered = true; }
    }
    group.clearLayers();
    (s.alarms || []).forEach(function(a){
      var color = COLORS[a.state] || COLORS.idle;
      var showCircle = a.state !== 'idle' || a.id === s.focus;
      if (showCircle) L.circle([a.lat, a.lng], {radius:a.radius, color:color, fillColor:color, fillOpacity:a.state==='current'?.18:.08, weight:2, interactive:false}).addTo(group);
      var m = L.marker([a.lat, a.lng], {icon: pinIcon(color, a.order || '')}).addTo(group);
      m.bindTooltip(a.name, {permanent: a.state !== 'idle', direction:'top', offset:[0,-26], className:'lbl'});
      m.on('click', function(){ send({type:'marker', id:a.id}); });
    });
    if (draftMarker) { map.removeLayer(draftMarker); draftMarker = null; }
    if (s.draft) {
      draftMarker = L.layerGroup([
        L.circle([s.draft.lat, s.draft.lng], {radius:s.draft.radius||0, color:COLORS.draft, fillOpacity:.1, weight:2, dashArray:'6 6', interactive:false}),
        L.marker([s.draft.lat, s.draft.lng], {icon: pinIcon(COLORS.draft, '+'), interactive:false})
      ]).addTo(map);
    }
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    if (s.route && s.route.length) routeLine = L.polyline(s.route, {color:'#1a73e8', weight:5, opacity:.75, interactive:false}).addTo(map);

    if (s.fit) {
      var pts = [];
      if (s.me) pts.push([s.me.lat, s.me.lng]);
      (s.fit === 'all' ? (s.alarms||[]).filter(function(a){return a.state!=='idle';}) : []).forEach(function(a){ pts.push([a.lat, a.lng]); });
      if (s.fit && s.fit.lat) pts.push([s.fit.lat, s.fit.lng]);
      if (s.draft) pts.push([s.draft.lat, s.draft.lng]);
      if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), {paddingTopLeft:[40,90], paddingBottomRight:[40,padBottom+30], maxZoom:15});
      else if (pts.length === 1) map.setView(pts[0], 15);
      centered = true;
    }
  };
  window.centerOn = function(lat, lng, z){ map.setView([lat, lng], z || Math.max(map.getZoom(), 15)); };
  send({type:'ready'});
  }
</script></body></html>`;
