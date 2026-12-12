// Leaflet + OpenStreetMap/CARTO tiles inside a WebView. No API key needed.
export const MAP_HTML = `<!DOCTYPE html>
<html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css">
<script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html,body,#map{height:100%;margin:0;background:#e8eef0}
  .me{width:16px;height:16px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-shadow:0 0 0 2px rgba(26,115,232,.35)}
  .err{position:absolute;top:40%;left:0;right:0;text-align:center;font:14px sans-serif;color:#555}
</style></head>
<body><div id="map"></div>
<script>
  function send(o){ window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
  if (typeof L === 'undefined') {
    document.body.innerHTML = '<div class="err">Map needs internet to load.<br>Alarm still works.</div>';
    send({type:'error'});
  } else {
  var map = L.map('map', {zoomControl:false, attributionControl:true}).setView([10.85, 76.27], 7);
  // Free, open, no-API-key tile servers. Falls back automatically if one fails.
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
  L.control.zoom({position:'bottomright'}).addTo(map);

  var meMarker = null, targetMarker = null, circle = null, routeLine = null, fitted = false;

  map.on('click', function(e){ send({type:'tap', lat:e.latlng.lat, lng:e.latlng.lng}); });

  window.update = function(s){
    if (s.me) {
      var ll = [s.me.lat, s.me.lng];
      if (!meMarker) meMarker = L.marker(ll, {icon: L.divIcon({className:'', html:'<div class="me"></div>', iconSize:[22,22], iconAnchor:[11,11]})}).addTo(map);
      else meMarker.setLatLng(ll);
    }
    if (s.target) {
      var t = [s.target.lat, s.target.lng];
      if (!targetMarker) targetMarker = L.marker(t).addTo(map); else targetMarker.setLatLng(t);
      if (!circle) circle = L.circle(t, {radius: s.radius, color:'#0E7C66', fillColor:'#0E7C66', fillOpacity:.15, weight:2}).addTo(map);
      else { circle.setLatLng(t); circle.setRadius(s.radius); }
    } else {
      if (targetMarker) { map.removeLayer(targetMarker); targetMarker = null; }
      if (circle) { map.removeLayer(circle); circle = null; }
    }
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    if (s.route && s.route.length) routeLine = L.polyline(s.route, {color:'#1a73e8', weight:5, opacity:.75}).addTo(map);

    if (s.fit) {
      var pts = [];
      if (s.me) pts.push([s.me.lat, s.me.lng]);
      if (s.target) pts.push([s.target.lat, s.target.lng]);
      if (circle) { var b = circle.getBounds(); pts.push(b.getNorthEast(), b.getSouthWest()); }
      if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), {padding:[40,40], maxZoom:16});
      else if (pts.length === 1) map.setView(pts[0], 14);
    } else if (!fitted && s.me && !s.target) {
      map.setView([s.me.lat, s.me.lng], 14); fitted = true;
    }
  };
  send({type:'ready'});
  }
</script></body></html>`;
