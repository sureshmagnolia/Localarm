// Distance helpers: straight-line (haversine) and road distance via OSRM.

const UA = 'Localarm/1.0 (github.com/sureshmagnolia/localarm)';

export function haversine(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

async function fetchWithTimeout(url, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA } });
  } finally {
    clearTimeout(t);
  }
}

// Returns { distance (m), duration (s), coords: [[lat,lng],...] } or throws.
export async function roadRoute(from, to, withGeometry = false) {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${from.lng},${from.lat};${to.lng},${to.lat}` +
    `?overview=${withGeometry ? 'full' : 'false'}&geometries=geojson`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Routing HTTP ${res.status}`);
  const json = await res.json();
  const r = json.routes && json.routes[0];
  if (!r) throw new Error('No route found');
  return {
    distance: r.distance,
    duration: r.duration,
    coords: withGeometry ? r.geometry.coordinates.map(([lng, lat]) => [lat, lng]) : null,
  };
}

export async function searchPlaces(q) {
  const url =
    'https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=in&q=' +
    encodeURIComponent(q);
  let res = await fetchWithTimeout(url);
  let list = res.ok ? await res.json() : [];
  if (!list.length) {
    // Retry without the India filter
    res = await fetchWithTimeout(url.replace('&countrycodes=in', ''));
    list = res.ok ? await res.json() : [];
  }
  return list.map((p) => ({
    name: p.display_name,
    lat: parseFloat(p.lat),
    lng: parseFloat(p.lon),
  }));
}

export function formatDistance(m) {
  if (m == null || isNaN(m)) return '—';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}
