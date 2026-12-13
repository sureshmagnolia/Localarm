// Thin wrapper over the native Android engine (modules/localarm-engine).
// GPS, distance checks, road distance, ringing and the notification all run
// natively in a foreground service, so they keep working when the app is in
// the background, during calls, or while another app (e.g. Maps) is in front.
import Engine from '../modules/localarm-engine';
import { loadAlarms } from './store';
import { loadSettings } from './settings';

const EMPTY = { trip: { active: false, queue: [], triggered: false, radiusOverride: null }, status: null };

function parseState() {
  if (!Engine) return EMPTY;
  try {
    const s = JSON.parse(Engine.getState());
    const st = s.status && s.status.alarmId ? { ...s.status, me: { lat: s.status.lat, lng: s.status.lng } } : null;
    return {
      trip: { active: !!s.active, queue: s.queue || [], triggered: !!s.triggered, radiusOverride: s.radiusOverride ?? null },
      status: st,
    };
  } catch {
    return EMPTY;
  }
}

export const loadTrip = async () => parseState().trip;
export const loadStatus = async () => parseState().status;
export const engineAvailable = () => !!Engine;

async function config(queue) {
  const [alarms, settings] = await Promise.all([loadAlarms(), loadSettings()]);
  const c = { alarms, settings };
  if (queue) c.queue = queue;
  return JSON.stringify(c);
}

export async function startTrip(queue) {
  if (!Engine) throw new Error('Native alarm engine missing in this build.');
  Engine.start(await config(queue));
}

/** Push edited alarms / settings to a running trip. */
export async function syncConfig() {
  if (!Engine) return;
  if (!parseState().trip.active) return;
  Engine.update(await config(null));
}

export async function updateQueue(queue) {
  if (!Engine) return;
  if (!queue.length) { Engine.stopAll(); return; }
  Engine.update(await config(queue));
}

export async function advance() { Engine && Engine.next(); }
export async function stopAll() { Engine && Engine.stopAll(); }
export async function snoozeCurrent(factor) { Engine && Engine.snooze(factor); }
export function setLockScreenMode(on) { try { Engine && Engine.setLockScreenMode(!!on); } catch {} }
