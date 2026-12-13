// Ringing: looping sound + vibration + a high-priority notification.
import { Platform, Vibration } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { SOUNDS, loadSettings } from './settings';

const CATEGORY_ID = 'arrival';

let player = null;
let playerSound = null;
let previewPlayer = null;
let autoStopTimer = null;

export async function setupNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === 'android') {
    // One channel per sound (Android fixes a channel's sound once created).
    for (const key of Object.keys(SOUNDS)) {
      const snd = SOUNDS[key];
      await Notifications.setNotificationChannelAsync(snd.channel, {
        name: `Arrival alarm – ${snd.label}`,
        importance: Notifications.AndroidImportance.MAX,
        sound: snd.name,
        enableVibrate: false, // vibration is handled by the app (can be turned off)
        bypassDnd: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        audioAttributes: {
          usage: Notifications.AndroidAudioUsage.ALARM,
          contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        },
      });
    }
    try { await Notifications.deleteNotificationChannelAsync('arrival-alarm'); } catch {}
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY_ID, [
    { identifier: 'stop', buttonTitle: 'Stop alarm', options: { opensAppToForeground: true } },
    { identifier: 'stopall', buttonTitle: 'Stop all', options: { opensAppToForeground: true } },
  ]);
}

async function startSound(soundKey, volume) {
  await setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix',
  });
  if (!player || playerSound !== soundKey) {
    try { player && player.remove(); } catch {}
    player = createAudioPlayer(SOUNDS[soundKey].file);
    playerSound = soundKey;
  }
  player.loop = true;
  player.volume = volume;
  player.seekTo(0);
  player.play();
}

// onAutoStop: called if the user set an auto-stop time and nobody pressed STOP.
export async function ring(targetName, distanceText, nextName, onAutoStop) {
  const st = await loadSettings();
  const snd = SOUNDS[st.sound] || SOUNDS.alarm;
  try {
    await startSound(SOUNDS[st.sound] ? st.sound : 'alarm', st.volume);
  } catch (e) {
    console.warn('Audio failed', e);
  }
  if (st.vibrate) Vibration.vibrate([0, 800, 400], true);
  await Notifications.scheduleNotificationAsync({
    content: {
      title: '📍 You are almost there!',
      body: `${targetName || 'Destination'} — ${distanceText} left` + (nextName ? `\nNext: ${nextName}` : ''),
      sound: snd.name,
      priority: Notifications.AndroidNotificationPriority.MAX,
      sticky: true,
      categoryIdentifier: CATEGORY_ID,
      data: { kind: 'arrival' },
    },
    trigger: Platform.OS === 'android' ? { channelId: snd.channel } : null,
  });
  clearTimeout(autoStopTimer);
  if (st.autoStopMin > 0) {
    autoStopTimer = setTimeout(() => {
      silence();
      onAutoStop && onAutoStop();
    }, st.autoStopMin * 60000);
  }
}

export async function silence() {
  clearTimeout(autoStopTimer);
  try {
    if (player) {
      player.pause();
      player.seekTo(0);
    }
  } catch {}
  Vibration.cancel();
  try {
    await Notifications.dismissAllNotificationsAsync();
  } catch {}
}

// Settings screen: play a sound for ~3 s.
export async function preview(soundKey, volume) {
  try {
    await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false, interruptionMode: 'duckOthers' });
    try { previewPlayer && previewPlayer.remove(); } catch {}
    previewPlayer = createAudioPlayer(SOUNDS[soundKey].file);
    previewPlayer.volume = volume;
    previewPlayer.play();
    setTimeout(() => { try { previewPlayer && previewPlayer.pause(); } catch {} }, 3000);
  } catch {}
}
