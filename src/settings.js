// User settings + saved places, stored in AsyncStorage (readable from the background task too).
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SETTINGS_KEY = 'localarm.settings';
export const PLACES_KEY = 'localarm.places';

export const SOUNDS = {
  alarm: { label: 'Beep', file: require('../assets/alarm.wav'), channel: 'localarm-beep', name: 'alarm.wav' },
  siren: { label: 'Siren', file: require('../assets/siren.wav'), channel: 'localarm-siren', name: 'siren.wav' },
  chime: { label: 'Chime', file: require('../assets/chime.wav'), channel: 'localarm-chime', name: 'chime.wav' },
};

export const DEFAULTS = {
  sound: 'alarm',
  volume: 1.0,          // 0.25 – 1.0
  vibrate: true,
  autoStopMin: 0,       // 0 = keep ringing until stopped
  snoozeFactor: 0.5,    // ring again at this fraction of the distance
  accuracy: 'high',     // 'high' | 'balanced'
};

export async function loadSettings() {
  try {
    const v = await AsyncStorage.getItem(SETTINGS_KEY);
    return { ...DEFAULTS, ...(v ? JSON.parse(v) : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveSettings(s) {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export async function loadPlaces() {
  try {
    const v = await AsyncStorage.getItem(PLACES_KEY);
    return v ? JSON.parse(v) : [];
  } catch {
    return [];
  }
}

export async function savePlaces(list) {
  await AsyncStorage.setItem(PLACES_KEY, JSON.stringify(list));
}
