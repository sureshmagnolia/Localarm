// Background location task. Must be imported from index.js so it is
// registered even when Android starts the app headless.
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { haversine, roadRoute, formatDistance } from './geo';
import { ring, silence } from './alarm';
import { loadSettings } from './settings';

export const TASK = 'localarm-location';
export const CFG_KEY = 'localarm.config';
export const STATUS_KEY = 'localarm.status';

// cfg: { target:{lat,lng,name}, radius:m, mode:'direct'|'road', active, triggered }
// status: { me:{lat,lng}, direct, road, roadAt, roadFrom, ratio, distance, source, error, at }

export async function getJSON(key) {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}
export const setJSON = (key, v) => AsyncStorage.setItem(key, JSON.stringify(v));

async function handleLocation(loc) {
  const cfg = await getJSON(CFG_KEY);
  if (!cfg || !cfg.active || !cfg.target) return;
  const me = { lat: loc.coords.latitude, lng: loc.coords.longitude };
  const prev = (await getJSON(STATUS_KEY)) || {};
  const direct = haversine(me, cfg.target);
  const st = { ...prev, me, direct, accuracy: loc.coords.accuracy, at: Date.now(), error: null };

  let distance = direct;
  let source = 'direct';

  if (cfg.mode === 'road') {
    // Road distance is always >= straight-line distance, so far away we can
    // refresh slowly; near the alarm radius we refresh often.
    const near = direct <= cfg.radius * 2 + 500;
    const maxAge = near ? 15000 : 45000;
    const movedSince = prev.roadFrom ? haversine(me, prev.roadFrom) : Infinity;
    const stale = !prev.roadAt || Date.now() - prev.roadAt > maxAge || movedSince > (near ? 100 : 400);

    let fresh = false;
    if (stale) {
      try {
        const r = await roadRoute(me, cfg.target);
        st.road = r.distance;
        st.roadAt = Date.now();
        st.roadFrom = me;
        st.ratio = direct > 30 ? r.distance / direct : 1;
        fresh = true;
      } catch (e) {
        st.error = 'Road distance unavailable (no internet?) – estimating';
      }
    }
    if (!fresh) {
      // Between fetches (or if routing failed) keep the road/straight ratio.
      st.road = prev.ratio ? direct * prev.ratio : null;
    }
    if (st.road != null) {
      distance = st.road;
      source = fresh ? 'road' : 'road (estimated)';
    } else {
      source = 'straight line (no road data yet)';
    }
  }

  st.distance = distance;
  st.source = source;
  await setJSON(STATUS_KEY, st);

  if (!cfg.triggered && distance <= cfg.radius) {
    await setJSON(CFG_KEY, { ...cfg, triggered: true });
    await ring(cfg.target.name, formatDistance(distance), () => stopTracking());
  }
}

TaskManager.defineTask(TASK, async ({ data, error }) => {
  if (error || !data || !data.locations || !data.locations.length) return;
  const loc = data.locations[data.locations.length - 1];
  try {
    await handleLocation(loc);
  } catch (e) {
    console.warn('Localarm task error', e);
  }
});

export async function startTracking(cfg) {
  await setJSON(CFG_KEY, { ...cfg, active: true, triggered: false });
  await setJSON(STATUS_KEY, {});
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
    await Location.stopLocationUpdatesAsync(TASK);
  }
  const settings = await loadSettings();
  const saver = settings.accuracy === 'balanced';
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: saver ? Location.Accuracy.Balanced : Location.Accuracy.High,
    timeInterval: saver ? 15000 : 5000,
    distanceInterval: saver ? 50 : 15,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Localarm is watching your trip',
      notificationBody: `Alarm at ${cfg.radius >= 1000 ? cfg.radius / 1000 + ' km' : cfg.radius + ' m'} (${cfg.mode === 'road' ? 'by road' : 'straight line'}) from ${cfg.target.name || 'destination'}`,
      notificationColor: '#0E7C66',
      killServiceOnDestroy: false,
    },
  });
  // Evaluate immediately with a fresh fix so short trips are caught.
  try {
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    await handleLocation(now);
  } catch {}
}

export async function stopTracking() {
  const cfg = await getJSON(CFG_KEY);
  if (cfg) await setJSON(CFG_KEY, { ...cfg, active: false, triggered: false });
  await silence();
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
      await Location.stopLocationUpdatesAsync(TASK);
    }
  } catch {}
}
