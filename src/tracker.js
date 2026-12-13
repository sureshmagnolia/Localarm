// Background location task. Must be imported from index.js so it is
// registered even when Android starts the app headless.
//
// Only the first alarm in the trip queue is watched. When it rings and is
// stopped (or auto-stops / is skipped), the next one in the queue takes over.
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { haversine, roadRoute, formatDistance } from './geo';
import { ring, silence } from './alarm';
import { loadSettings } from './settings';
import { STATUS_KEY, getJSON, setJSON, loadAlarms, loadTrip, saveTrip } from './store';

export const TASK = 'localarm-location';

let busy = false;

async function handleLocation(loc) {
  const trip = await loadTrip();
  if (!trip.active || !trip.queue.length) return;
  const alarms = await loadAlarms();
  const cur = alarms.find((a) => a.id === trip.queue[0]);
  if (!cur) {
    // Current alarm was deleted while the trip was running.
    await advance();
    return;
  }
  const radius = trip.radiusOverride || cur.radius;
  const me = { lat: loc.coords.latitude, lng: loc.coords.longitude };
  let prev = (await getJSON(STATUS_KEY)) || {};
  if (prev.alarmId !== cur.id) prev = {};
  const direct = haversine(me, cur);
  const st = { ...prev, alarmId: cur.id, me, direct, accuracy: loc.coords.accuracy, at: Date.now(), error: null };

  let distance = direct;
  let source = 'straight line';

  if (cur.mode === 'road') {
    // Road distance >= straight-line distance, so refresh slowly when far
    // away and often near the alarm radius.
    const near = direct <= radius * 2 + 500;
    const maxAge = near ? 15000 : 45000;
    const movedSince = prev.roadFrom ? haversine(me, prev.roadFrom) : Infinity;
    const stale = !prev.roadAt || Date.now() - prev.roadAt > maxAge || movedSince > (near ? 100 : 400);
    let fresh = false;
    if (stale) {
      try {
        const r = await roadRoute(me, cur);
        st.road = r.distance;
        st.roadAt = Date.now();
        st.roadFrom = me;
        st.ratio = direct > 30 ? r.distance / direct : 1;
        fresh = true;
      } catch {
        st.error = 'Road distance unavailable (no internet?) – estimating';
      }
    }
    if (!fresh) st.road = prev.ratio ? direct * prev.ratio : null;
    if (st.road != null) {
      distance = st.road;
      source = fresh ? 'by road' : 'by road (estimated)';
    } else {
      source = 'straight line (no road data yet)';
    }
  }

  st.distance = distance;
  st.source = source;
  // Distance when this alarm became current – used for the progress bar.
  if (st.startDistance == null || st.startDistance < distance) st.startDistance = distance;
  await setJSON(STATUS_KEY, st);

  if (!trip.triggered && distance <= radius) {
    await saveTrip({ ...trip, triggered: true });
    const next = alarms.find((a) => a.id === trip.queue[1]);
    await ring(cur.name, formatDistance(distance), next ? next.name : null, () => advance());
  }
}

TaskManager.defineTask(TASK, async ({ data, error }) => {
  if (error || !data || !data.locations || !data.locations.length) return;
  if (busy) return; // a previous fix is still being processed (e.g. waiting for routing)
  busy = true;
  try {
    await handleLocation(data.locations[data.locations.length - 1]);
  } catch (e) {
    console.warn('Localarm task error', e);
  } finally {
    busy = false;
  }
});

function radiusText(m) {
  return formatDistance(m);
}

async function startUpdates(trip) {
  const alarms = await loadAlarms();
  const cur = alarms.find((a) => a.id === trip.queue[0]);
  const next = alarms.find((a) => a.id === trip.queue[1]);
  const settings = await loadSettings();
  const saver = settings.accuracy === 'balanced';
  const left = trip.queue.length;
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: saver ? Location.Accuracy.Balanced : Location.Accuracy.High,
    timeInterval: saver ? 15000 : 5000,
    distanceInterval: saver ? 50 : 15,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: `Now: ${cur ? cur.name : '—'}`,
      notificationBody:
        `Rings ${radiusText(trip.radiusOverride || (cur && cur.radius))} before (${cur && cur.mode === 'road' ? 'by road' : 'straight line'})` +
        (next ? `  •  Next: ${next.name}` : '  •  Last stop') +
        (left > 2 ? ` (+${left - 2} more)` : ''),
      notificationColor: '#0E7C66',
      killServiceOnDestroy: false,
    },
  });
}

async function checkNow() {
  try {
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    if (!busy) {
      busy = true;
      try { await handleLocation(now); } finally { busy = false; }
    }
  } catch {}
}

// Start a trip with the given alarm ids, in order.
export async function startTrip(queue) {
  const trip = { active: true, queue: [...queue], triggered: false, radiusOverride: null, startedAt: Date.now() };
  await saveTrip(trip);
  await setJSON(STATUS_KEY, {});
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
    await Location.stopLocationUpdatesAsync(TASK);
  }
  await startUpdates(trip);
  await checkNow();
}

// Finish the current alarm and move to the next in the queue.
export async function advance() {
  await silence();
  const trip = await loadTrip();
  const queue = trip.queue.slice(1);
  if (!trip.active || !queue.length) {
    await stopAll();
    return;
  }
  const next = { ...trip, queue, triggered: false, radiusOverride: null };
  await saveTrip(next);
  await setJSON(STATUS_KEY, {});
  try {
    await startUpdates(next); // refreshes the notification text (Now / Next)
  } catch (e) {
    console.warn('restart failed', e);
  }
  await checkNow();
}

// Ring again later for the current alarm, at a fraction of its distance.
export async function snoozeCurrent(factor) {
  await silence();
  const trip = await loadTrip();
  const alarms = await loadAlarms();
  const cur = alarms.find((a) => a.id === trip.queue[0]);
  if (!cur) return;
  const base = trip.radiusOverride || cur.radius;
  const r = Math.max(50, Math.round(base * factor));
  const next = { ...trip, triggered: false, radiusOverride: r };
  await saveTrip(next);
  try { await startUpdates(next); } catch {}
}

export async function stopAll() {
  await saveTrip({ active: false, queue: [], triggered: false, radiusOverride: null });
  await silence();
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) {
      await Location.stopLocationUpdatesAsync(TASK);
    }
  } catch {}
}

// Change the queue order / contents while a trip is running.
export async function updateQueue(queue) {
  const trip = await loadTrip();
  if (!trip.active) return;
  if (!queue.length) { await stopAll(); return; }
  const changedCurrent = queue[0] !== trip.queue[0];
  const next = { ...trip, queue, ...(changedCurrent ? { triggered: false, radiusOverride: null } : {}) };
  if (changedCurrent) { await silence(); await setJSON(STATUS_KEY, {}); }
  await saveTrip(next);
  try { await startUpdates(next); } catch {}
  if (changedCurrent) await checkNow();
}
