# Localarm 📍⏰

GPS arrival alarm for Android. Pick a destination, set how far before it you want to be woken, and Localarm rings, even with the screen off.

## Features
- **Multiple saved alarms**: name each one (place name auto-filled), set its own distance and mode
- **Queue**: tick several alarms, order them with ▲▼; the app watches #1, then moves to #2 after you stop it
- **Add places** by press-and-hold on the map, search, or typing/pasting coordinates (or a Google Maps link)
- **Notification** shows the current alarm and the next one
- **Map** (OpenStreetMap, no API key)
- **Custom alarm distance** in metres or km, with quick presets
- **Two distance modes**
  - *Straight line*: GPS only, works offline
  - *By road*: real driving distance via OSRM, re-checked every 15–45 s, estimated in between, and falls back gracefully without internet
- Runs in the background (foreground service) and rings with a looping alarm, vibration and a full-priority notification
- Big STOP button, or "remind me again at half the distance"

## Get the APK
Every push to `main` builds an APK with GitHub Actions.
Open **Releases** (or **Actions → latest run → Artifacts**) and download `Localarm-N.apk` on your phone.

## Phone setup (one time)
1. Allow location **"All the time"**
2. Allow notifications
3. Settings → Apps → Localarm → Battery → **Unrestricted** (stops aggressive battery savers from killing the alarm)

## Develop
```bash
npm install
npx expo run:android   # needs Android SDK
```
Built with Expo SDK 54: expo-location, expo-task-manager, expo-notifications, expo-audio, react-native-webview + Leaflet.
