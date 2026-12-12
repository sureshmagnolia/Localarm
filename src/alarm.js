// Ringing: looping sound + vibration + a high-priority notification.
import { Platform, Vibration } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';

export const CHANNEL_ID = 'arrival-alarm';
const CATEGORY_ID = 'arrival';

let player = null;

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
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Arrival alarm',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'alarm.wav',
      vibrationPattern: [0, 800, 400, 800],
      enableVibrate: true,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
    });
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY_ID, [
    { identifier: 'stop', buttonTitle: 'Stop alarm', options: { opensAppToForeground: true } },
  ]);
}

export async function ring(targetName, distanceText) {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    });
    if (!player) player = createAudioPlayer(require('../assets/alarm.wav'));
    player.loop = true;
    player.volume = 1.0;
    player.seekTo(0);
    player.play();
  } catch (e) {
    console.warn('Audio failed', e);
  }
  Vibration.vibrate([0, 800, 400], true);
  await Notifications.scheduleNotificationAsync({
    content: {
      title: '📍 You are almost there!',
      body: `${targetName || 'Destination'} — ${distanceText} left`,
      sound: 'alarm.wav',
      priority: Notifications.AndroidNotificationPriority.MAX,
      sticky: true,
      categoryIdentifier: CATEGORY_ID,
      data: { kind: 'arrival' },
    },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

export async function silence() {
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
