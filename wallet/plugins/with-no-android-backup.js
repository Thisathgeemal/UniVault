// @ts-check
/**
 * Expo config plugin: nothing of the wallet goes into Android backups or device-to-device transfers
 * (docs/security/credential-vault.md §7). The vault files would be unreadable on another phone
 * anyway (their key never leaves this one); this keeps even the ciphertext at home.
 *
 *   - Android 11 and lower: android:fullBackupContent, everything excluded;
 *   - Android 12 and higher: android:dataExtractionRules, everything excluded from cloud backup AND
 *     from device transfer (android:allowBackup="false", set in app.config.ts, no longer stops
 *     transfers there).
 *
 * Replaces expo-secure-store's own rules (configureAndroidBackup: false in app.config.ts), which
 * only keep its entries out. Applies to development and release builds; NOT to Expo Go, which is
 * somebody else's app with its own manifest.
 */
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

/** Every backup domain of an app's private and external storage. */
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external'];

const excludes = (/** @type {string} */ indent) =>
  DOMAINS.map((domain) => `${indent}<exclude domain="${domain}" path="."/>`).join('\n');

const HEADER = '<?xml version="1.0" encoding="utf-8"?>\n';

/** @type {Record<string, string>} file name (res/xml) → content */
const FILES = {
  univault_backup_rules: `${HEADER}<full-backup-content>\n${excludes('  ')}\n</full-backup-content>\n`,
  univault_data_extraction_rules:
    `${HEADER}<data-extraction-rules>\n` +
    `  <cloud-backup>\n${excludes('    ')}\n  </cloud-backup>\n` +
    `  <device-transfer>\n${excludes('    ')}\n  </device-transfer>\n` +
    `</data-extraction-rules>\n`,
};

/** The manifest attributes of <application>. */
const ATTRIBUTES = {
  'android:allowBackup': 'false',
  'android:fullBackupContent': '@xml/univault_backup_rules',
  'android:dataExtractionRules': '@xml/univault_data_extraction_rules',
};

/** @param {string} xmlDir */
function writeRules(xmlDir) {
  fs.mkdirSync(xmlDir, { recursive: true });
  for (const [name, content] of Object.entries(FILES)) {
    fs.writeFileSync(path.join(xmlDir, `${name}.xml`), content);
  }
}

/** @type {import('expo/config-plugins').ConfigPlugin} */
const withNoAndroidBackup = (config) => {
  const withManifest = withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    Object.assign(application.$, ATTRIBUTES);
    return mod;
  });
  return withDangerousMod(withManifest, [
    'android',
    (mod) => {
      writeRules(path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml'));
      return mod;
    },
  ]);
};

module.exports = withNoAndroidBackup;
module.exports.ATTRIBUTES = ATTRIBUTES;
module.exports.FILES = FILES;
module.exports.writeRules = writeRules;
