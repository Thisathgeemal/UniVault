/**
 * Start-up check of the issuer signing keys (server.ts: after migrations, before listening).
 *
 * Loads every active key through the key store: decrypt, derive the public key, require its
 * RFC 7638 thumbprint to equal the stored kid and the public key to equal the stored public JWK.
 *
 * - strict (always in production, ISSUER_KEYS_STRICT_STARTUP): any failure → one error line per
 *   failed issuer (issuer id + kid + code) and the server must exit before listening.
 * - not strict (development/test default): one warning per failure; the server starts, signing
 *   for that issuer answers 503 ISSUER_KEY_UNAVAILABLE and the other issuers keep working.
 * - file mode outside production: warn about key files readable by group/others; on Windows,
 *   where POSIX modes do not apply, say once (debug) that the check was skipped.
 *
 * - the data key of verification claims (VERIFICATION_DATA_KEY, Decision 050): in production it must exist and decrypt,
 *   or the server must not start; outside production a missing one is made here (file mode) and a failure is a warning
 *   (accepted verifications are then recorded without their claims).
 *
 * Log lines contain issuer ids, kids, codes and counts only.
 */
import type { Logger } from 'pino';
import { KeyStoreError, VERIFICATION_DATA_KEY, type KeyStore } from './key-store.js';

export interface StartupKeyCheckResult {
  /** False: the server must not start (strict mode with at least one failure). */
  ok: boolean;
  activeKeys: number;
  loaded: number;
}

export async function checkIssuerKeysAtStartup(
  keyStore: KeyStore,
  options: { strict: boolean; production: boolean; logger: Logger },
): Promise<StartupKeyCheckResult> {
  const { logger } = options;
  const report = await keyStore.init({ checkFilePermissions: !options.production });

  for (const failure of report.failures) {
    const line = { issuerId: failure.issuerId, kid: failure.kid, code: failure.code };
    if (options.strict) logger.error(line, 'Issuer key check failed');
    else
      logger.warn(
        line,
        'Issuer key check failed – signing for this issuer answers 503 ISSUER_KEY_UNAVAILABLE',
      );
  }
  for (const file of report.insecureFiles) {
    logger.warn(
      { issuerId: file.issuerId, kid: file.kid },
      'Issuer key file is readable by group or others – restrict it to the owner (chmod 600)',
    );
  }
  if (report.permissionCheck === 'skipped_windows') {
    logger.debug(
      'Issuer key file permission check skipped: POSIX file modes do not apply on Windows',
    );
  }

  let dataKeyOk = true;
  try {
    await keyStore.getDataKey(VERIFICATION_DATA_KEY);
  } catch (err) {
    dataKeyOk = false;
    /* v8 ignore next -- getDataKey() throws KeyStoreError only */
    const line = err instanceof KeyStoreError ? { issuerId: err.issuerId, code: err.code } : {};
    if (options.production)
      logger.fatal(
        line,
        'Verification data key missing or not decryptable – run npm run keys:init (and keys:bundle in env mode); refusing to start',
      );
    else
      logger.warn(
        line,
        'Verification data key missing or not decryptable – accepted verifications are recorded without their claims',
      );
  }

  const summary = { source: keyStore.source, activeKeys: report.activeKeys, loaded: report.loaded };
  const message = `issuer keys loaded: ${report.loaded}/${report.activeKeys}`;
  const ok = !(options.strict && report.failures.length > 0) && (dataKeyOk || !options.production);
  if (!ok) {
    logger.fatal(summary, `${message} – refusing to start (strict key check)`);
  } else if (report.failures.length > 0) {
    logger.warn(summary, `${message} – starting degraded`);
  } else {
    logger.info(summary, message);
  }
  return { ok, activeKeys: report.activeKeys, loaded: report.loaded };
}
