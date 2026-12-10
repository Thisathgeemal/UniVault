/**
 * Device recognition (Decision 072, backend/config/wallet-releases.json): is the client that talked to a verification
 * endpoint a RELEASED UniVault wallet? Only from the wallet's own header (`UniVault-Wallet: <android|ios>/<x.y.z>`,
 * parseDeviceHint()): never a User-Agent, never a device identifier.
 *
 *   device_unrecognised = header missing  OR  platform unknown (header absent or malformed)  OR  version not released
 *
 * Deliberately NOT device-level identity: no installation id, key thumbprint or fingerprint goes into an event. Knowing
 * WHICH phone made two verifications would let the platform (and anyone with the dataset) follow a holder across
 * verifiers: that is tracking, which the event model rules out (Decisions 062, 063). "Is this a wallet we shipped?"
 * needs no identity at all.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { DeviceHint } from './verification-events.js';

const VERSION = z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/);
export const walletReleasesSchema = z
  .object({
    _comment: z.string().optional(),
    current: VERSION,
    android: z.array(VERSION).min(1),
    ios: z.array(VERSION).min(1),
  })
  .strict()
  .refine((r) => r.android.includes(r.current) || r.ios.includes(r.current), {
    message: 'current must be a released version',
  });
export type WalletReleases = z.infer<typeof walletReleasesSchema>;

/** backend/config/wallet-releases.json (the same path from src/services and dist/services). */
export const WALLET_RELEASES_FILE = new URL('../../config/wallet-releases.json', import.meta.url);

/** Reads and checks a releases file; throws on a malformed one (a deployment error: the server must not start). */
export function loadWalletReleases(file: URL | string = WALLET_RELEASES_FILE): WalletReleases {
  return walletReleasesSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

let releases: WalletReleases | null = null;
/** The configured releases, read once. */
export function walletReleases(): WalletReleases {
  releases ??= loadWalletReleases();
  return releases;
}

/** True when the hint is NOT a released wallet (unknown platform, or a version that was never released). */
export function isDeviceUnrecognised(
  device: DeviceHint,
  list: WalletReleases = walletReleases(),
): boolean {
  if (device.platform === 'unknown' || device.walletVersion === null) return true;
  return !list[device.platform].includes(device.walletVersion);
}
