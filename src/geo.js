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

// Short, readable place name for a point (Nominatim reverse geocoding).
export async function reverseName(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=17&addressdetails=1&lat=${lat}&lon=${lng}`;
    const res = await fetchWithTimeout(url, 8000);
    if (!res.ok) return null;
    const j = await res.json();
    const a = j.address || {};
    const main = j.name || a.amenity || a.building || a.shop || a.tourism || a.road || a.neighbourhood || a.suburb || a.village;
    const area = a.village || a.town || a.city || a.suburb || a.county || a.state_district;
    const parts = [main, area].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i);
    return parts.length ? parts.join(', ') : (j.display_name || '').split(',').slice(0, 2).join(',').trim() || null;
  } catch {
    return null;
  }
}

// Shorten a long search result name: "A, B, C, D, India" -> "A, B"
export const shortName = (n) => (n || '').split(',').slice(0, 2).join(',').trim();

// Accepts "10.7867, 76.6548", "10.7867 76.6548", a Google Maps link with @lat,lng or ?q=lat,lng
export function parseCoords(text) {
  if (!text) return null;
  const t = String(text).trim();
  const m =
    t.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
    t.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
    t.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lng = parseFloat(m[2]);
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export const validLat = (v) => isFinite(v) && Math.abs(v) <= 90;
export const validLng = (v) => isFinite(v) && Math.abs(v) <= 180;
