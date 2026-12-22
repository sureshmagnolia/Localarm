const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE_CONFIG_MARKER = '// localarm-release-signing';

function addReleaseSigning(contents) {
  if (contents.includes(RELEASE_CONFIG_MARKER)) {
    return contents;
  }

  const signingConfigsAnchor = /signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\}\s*\r?\n([ \t]*\})/;
  if (!signingConfigsAnchor.test(contents)) {
    throw new Error('withReleaseSigning: could not locate signingConfigs.debug block in android/app/build.gradle');
  }

  let updated = contents.replace(
    signingConfigsAnchor,
    (match, closingBrace) =>
      match.slice(0, match.length - closingBrace.length) +
      `        ${RELEASE_CONFIG_MARKER}
        release {
            def ksPath = (System.getenv("ANDROID_KEYSTORE_PATH") ?: findProperty("MYAPP_UPLOAD_STORE_FILE"))?.toString()?.trim()
            if (ksPath) {
                storeFile file(ksPath)
                storePassword((System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: findProperty("MYAPP_UPLOAD_STORE_PASSWORD"))?.toString())
                keyAlias((System.getenv("ANDROID_KEY_ALIAS") ?: findProperty("MYAPP_UPLOAD_KEY_ALIAS"))?.toString())
                keyPassword((System.getenv("ANDROID_KEY_PASSWORD") ?: findProperty("MYAPP_UPLOAD_KEY_PASSWORD"))?.toString())
            }
        }
${closingBrace}`
  );

  const releaseSigningAnchor = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
  if (!releaseSigningAnchor.test(updated)) {
    throw new Error('withReleaseSigning: could not locate buildTypes.release signingConfig in android/app/build.gradle');
  }

  updated = updated.replace(
    releaseSigningAnchor,
    `$1def hasReleaseKeystore = (System.getenv("ANDROID_KEYSTORE_PATH") ?: findProperty("MYAPP_UPLOAD_STORE_FILE"))?.toString()?.trim()
            signingConfig hasReleaseKeystore ? signingConfigs.release : signingConfigs.debug`
  );

  return updated;
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withReleaseSigning only supports Groovy android/app/build.gradle');
    }
    cfg.modResults.contents = addReleaseSigning(cfg.modResults.contents);
    return cfg;
  });
};
