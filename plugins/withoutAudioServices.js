// expo-audio declares media-playback and microphone foreground services that
// Localarm never starts (it only previews sounds). Removing them avoids
// needless foreground-service declarations on Google Play.
const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

const SERVICES = [
  'expo.modules.audio.service.AudioControlsService',
  'expo.modules.audio.service.AudioRecordingService',
];

module.exports = (config) => withAndroidManifest(config, (cfg) => {
  AndroidConfig.Manifest.ensureToolsAvailable(cfg.modResults);
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
  app.service = (app.service || []).filter((s) => !SERVICES.includes(s.$['android:name']));
  for (const name of SERVICES) app.service.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
  return cfg;
});
