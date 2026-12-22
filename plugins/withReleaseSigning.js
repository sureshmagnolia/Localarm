// Signs release builds with the Play upload key when LOCALARM_KEYSTORE is set
// (path to the .jks). Without it, builds keep Expo's default debug signing.
const { withAppBuildGradle } = require('expo/config-plugins');

const CONFIG = `signingConfigs {
        if (System.getenv('LOCALARM_KEYSTORE')) {
            upload {
                storeFile file(System.getenv('LOCALARM_KEYSTORE'))
                storePassword System.getenv('LOCALARM_KEYSTORE_PASSWORD')
                keyAlias System.getenv('LOCALARM_KEY_ALIAS') ?: 'upload'
                keyPassword System.getenv('LOCALARM_KEY_PASSWORD') ?: System.getenv('LOCALARM_KEYSTORE_PASSWORD')
            }
        }`;

module.exports = (config) => withAppBuildGradle(config, (cfg) => {
  let g = cfg.modResults.contents;
  if (g.includes('LOCALARM_KEYSTORE')) return cfg;
  const release = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?signingConfig )signingConfigs\.debug/;
  if (!/signingConfigs\s*\{/.test(g) || !release.test(g)) {
    throw new Error('withReleaseSigning: unexpected app/build.gradle layout');
  }
  g = g.replace(release, "$1(System.getenv('LOCALARM_KEYSTORE') ? signingConfigs.upload : signingConfigs.debug)");
  g = g.replace(/signingConfigs\s*\{/, () => CONFIG);
  cfg.modResults.contents = g;
  return cfg;
});
