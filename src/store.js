// Persistent data shared by the UI and the background task.
//
// alarms: [{ id, name, lat, lng, radius (m), mode: 'direct'|'road', createdAt }]
// selection: [id, ...]  – ticked alarms, in queue order (persisted so it survives restarts)
// trip: { active, queue: [id, ...], triggered, radiusOverride, startedAt }
//       queue[0] is the alarm being watched now, queue[1] is next.
// status: { alarmId, me, direct, road, roadAt, roadFrom, ratio, distance, source, error, accuracy, at }
import AsyncStorage from '@react-native-async-storage/async-storage';

export const ALARMS_KEY = 'localarm.alarms';
export const SELECTION_KEY = 'localarm.selection';
export const TRIP_KEY = 'localarm.trip';
export const STATUS_KEY = 'localarm.status';

const OLD_CFG_KEY = 'localarm.config';
const OLD_PLACES_KEY = 'localarm.places';

export async function getJSON(key, fallback = null) {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
export const setJSON = (key, v) => AsyncStorage.setItem(key, JSON.stringify(v));

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const loadAlarms = () => getJSON(ALARMS_KEY, []);
export const saveAlarms = (list) => setJSON(ALARMS_KEY, list);
export const loadSelection = () => getJSON(SELECTION_KEY, []);
export const saveSelection = (ids) => setJSON(SELECTION_KEY, ids);
export const loadTrip = () => getJSON(TRIP_KEY, { active: false, queue: [] });
export const saveTrip = (t) => setJSON(TRIP_KEY, t);

export async function upsertAlarm(alarm) {
  const list = await loadAlarms();
  const i = list.findIndex((a) => a.id === alarm.id);
  if (i >= 0) list[i] = alarm;
  else list.unshift(alarm);
  await saveAlarms(list);
  return list;
}

export async function deleteAlarm(id) {
  const list = (await loadAlarms()).filter((a) => a.id !== id);
  await saveAlarms(list);
  const sel = (await loadSelection()).filter((x) => x !== id);
  await saveSelection(sel);
  return { list, sel };
}

// One-time move from the single-destination version (builds 1–3).
export async function migrate() {
  const existing = await AsyncStorage.getItem(ALARMS_KEY);
  if (existing) return;
  const out = [];
  const places = await getJSON(OLD_PLACES_KEY, []);
  for (const p of places) {
    out.push({ id: newId(), name: p.name, lat: p.lat, lng: p.lng, radius: 1000, mode: 'direct', createdAt: Date.now() });
  }
  const cfg = await getJSON(OLD_CFG_KEY);
  if (cfg && cfg.target && !out.some((a) => Math.abs(a.lat - cfg.target.lat) < 1e-5 && Math.abs(a.lng - cfg.target.lng) < 1e-5)) {
    out.unshift({
      id: newId(),
      name: (cfg.target.name || 'Destination').split(',').slice(0, 2).join(',').trim(),
      lat: cfg.target.lat,
      lng: cfg.target.lng,
      radius: cfg.radius || 1000,
      mode: cfg.mode || 'direct',
      createdAt: Date.now(),
    });
  }
  await saveAlarms(out);
  await AsyncStorage.multiRemove([OLD_CFG_KEY, OLD_PLACES_KEY, STATUS_KEY]);
}
