/**
 * The check between receiving a credential and storing it: NEVER STORE AN UNVERIFIED CREDENTIAL
 * (docs/security/credential-vault.md). All of these must hold, or nothing is kept:
 *
 * - the issuer's RS256 signature, with the key of that kid from the issuer's own published key set;
 * - `typ` dc+sd-jwt, no critical extensions, no key-binding JWT attached;
 * - `iss` is the credential issuer of the offer, `vct` the offered configuration's;
 * - `cnf.jwk` is exactly the key made for this credential;
 * - every disclosure is one the issuer signed (crypto-core);
 * - not expired, not from the future, with an id and dates.
 */
import { base64UrlToBytes, verifySdJwt, type IssuerPublicJwk } from '@univault/crypto-core';
import type { HolderPublicJwk } from '../security/keys';
import { displayText } from './parse-offer';

/** How far the issuer's clock may be ahead of the phone's. */
export const CLOCK_SKEW_SECONDS = 60;

export interface ExpectedCredential {
  issuer: string;
  vct: string;
  keys: readonly IssuerPublicJwk[];
  holderKey: HolderPublicJwk;
  /** Seconds since 1970. */
  now: number;
}

/** Only ever made from a credential that passed every check. */
export interface VerifiedCredential {
  credentialId: string;
  /** The issuer's name as it signed it, for display; null if it did not. */
  issuerName: string | null;
  holderName: string | null;
  issuedAt: string;
  expiresAt: string;
  /** Subject claims, in the order of the disclosures. The holder may withhold each of them. */
  disclosed: { name: string; value: unknown }[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1e11;
const shown = (value: unknown): string | null =>
  isText(value) ? displayText(value).trim().slice(0, 200) || null : null;
const instant = (seconds: number) => new Date(seconds * 1000).toISOString();

/** The kid in the token's header, to choose the key; the verifier decodes and checks it itself. */
function headerKid(token: string): unknown {
  try {
    const header = base64UrlToBytes(token.slice(0, token.indexOf('.')));
    return (JSON.parse(new TextDecoder().decode(header)) as { kid?: unknown }).kid;
  } catch {
    return undefined;
  }
}

/** null = refused (why is not shown to the holder and not logged). Never throws. */
export async function verifyReceivedCredential(
  token: string,
  expected: ExpectedCredential,
): Promise<VerifiedCredential | null> {
  return check(token, expected).catch(() => null);
}

async function check(
  token: string,
  expected: ExpectedCredential,
): Promise<VerifiedCredential | null> {
  if (!token.endsWith('~')) return null; // a credential has no key-binding JWT
  const kid = headerKid(token);
  const key = expected.keys.find((candidate) => candidate.kid === kid);
  if (!key) return null;
  // kid, algorithm, signature, disclosures, exp and nbf
  const { valid, header, payload, claims, disclosedClaimNames } = await verifySdJwt(token, key, {
    currentDate: expected.now,
    clockSkewSeconds: CLOCK_SKEW_SECONDS,
  });
  if (!valid || !header || !payload || !claims) return null;
  if (header.typ !== 'dc+sd-jwt' || Object.hasOwn(header, 'crit')) return null;
  if (payload.iss !== expected.issuer || payload.vct !== expected.vct) return null;

  const cnf = isObject(payload.cnf) && isObject(payload.cnf.jwk) ? payload.cnf.jwk : {};
  const { kty, crv, x, y } = expected.holderKey;
  if (cnf.kty !== kty || cnf.crv !== crv || cnf.x !== x || cnf.y !== y) return null;

  const { jti, iat, exp } = payload;
  if (!isText(jti) || !isTime(iat) || !isTime(exp)) return null;
  if (iat > expected.now + CLOCK_SKEW_SECONDS || exp <= expected.now) return null;

  return {
    credentialId: jti,
    issuerName: shown(payload.issuer_name),
    holderName: shown(claims.full_name),
    issuedAt: instant(iat),
    expiresAt: instant(exp),
    disclosed: disclosedClaimNames.map((name) => ({ name, value: claims[name] })),
  };
}
