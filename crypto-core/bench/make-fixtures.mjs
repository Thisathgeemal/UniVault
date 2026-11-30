// Generates src/bench/fixtures.ts: two SYNTHETIC credentials (Employment and KYC, every claim of the schemas, a 40 KB
// portrait) and one RS256 signature per key size, for the benchmark.
//
//   npm run build && node bench/make-fixtures.mjs
//
// - The RSA issuer keys are generated here and THROWN AWAY: only public keys and signatures are saved.
// - The holder key is the PUBLISHED key of RFC 6979 A.2.5, so that a key-binding JWT can be made. It protects nothing.
// - The portrait is made by src/bench/portrait.ts on both sides; the file keeps only its salt.
import { createSign, generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { syntheticPortrait, portraitDisclosure } from '../dist/bench/portrait.js';
import { RFC6979_HOLDER_JWK } from '../dist/bench/vectors.js';
import { createSdJwt, generateIssuerKeys, verifySdJwt } from '../dist/node/index.js';

const issuer = await generateIssuerKeys(); // 2048 bits, in memory only
const { kty, n, e, kid, alg, use } = issuer.publicJwk;
const issuerJwk = { kty, n, e, kid, alg, use };

const person = {
  employment: {
    employee_id: 'BENCH-00001',
    full_name: 'Benchmark Test Holder',
    nic_number: '200000000000',
    designation: 'Senior Logistics Coordinator',
    department: 'Operations',
    employment_type: 'permanent',
    date_of_joining: '2019-07-03',
    work_location: 'Galle Branch',
    work_email: 'holder@employer.example',
    work_phone: '+94110000000',
  },
  kyc: {
    full_name: 'Benchmark Test Holder',
    id_document_type: 'passport',
    id_document_number: 'N0000000',
    id_document_expiry: '2035-01-01',
    date_of_birth: '2000-01-01',
    age_over_18: true,
    nationality: 'LK',
    permanent_address: {
      line1: 'No. 1, Test Road',
      city: 'Galle',
      district: 'Galle',
      postal_code: '80000',
      country: 'LK',
    },
    residential_address: {
      line1: 'No. 2, Test Road',
      city: 'Matara',
      district: 'Matara',
      postal_code: '81000',
      country: 'LK',
    },
    residence_proof_type: 'electricity_bill',
    mobile_number: '+94710000000',
    email: 'holder@bank.example',
    occupation: 'Employee',
    employer_name: 'Synthetic Employer (Demo)',
    public_position: 'none',
  },
};

async function credential(name, schemaFile, issuerId, extra) {
  const schema = JSON.parse(
    readFileSync(new URL(`../../docs/schemas/${schemaFile}`, import.meta.url), 'utf8'),
  );
  const { vct, selectivelyDisclosable, schemaVersion } = schema['x-univault'];
  const iss = `https://issuer.example/api/v1/issuers/${issuerId}`;
  const jti = '00000000-0000-4000-8000-00000000000' + (name === 'kyc' ? '2' : '1');
  const sdJwt = await createSdJwt(
    {
      iss,
      vct,
      issuer_name: 'Synthetic Issuer (Benchmark)',
      schema_version: schemaVersion,
      jti,
      iat: 1798761600, // 1 Jan 2027: fixed
      exp: 4102444800, // 1 Jan 2100
      status: { status_uri: `https://issuer.example/api/v1/status/${jti}` },
      ...extra,
      ...person[name],
      portrait: syntheticPortrait(),
    },
    selectivelyDisclosable,
    { kid: issuer.kid, privateKey: issuer.privateKeyPem },
    { holderJwk: RFC6979_HOLDER_JWK },
  );
  const result = await verifySdJwt(sdJwt, issuerJwk, { currentDate: 1800000000 });
  if (!result.valid || result.disclosedClaimNames.length !== selectivelyDisclosable.length) {
    throw new Error(`${name}: the credential does not verify`);
  }
  const [jwt, ...rest] = sdJwt.split('~');
  const disclosures = rest.slice(0, -1);
  const index = disclosures.findIndex(
    (d) => JSON.parse(Buffer.from(d, 'base64url'))[1] === 'portrait',
  );
  const [salt] = JSON.parse(Buffer.from(disclosures[index], 'base64url'));
  if (disclosures[index] !== portraitDisclosure(salt)) throw new Error(`${name}: portrait differs`);
  disclosures.splice(index, 1);
  return {
    issuer: iss,
    vct,
    jwt,
    disclosures,
    portraitIndex: index,
    portraitSalt: salt,
    claimNames: selectivelyDisclosable,
  };
}

const employment = await credential(
  'employment',
  'employment-credential.v1.schema.json',
  'employer-x',
  {},
);
const kyc = await credential('kyc', 'kyc-credential.v1.schema.json', 'bank-x', {
  kyc_verification_date: '2026-12-01',
});

/** RS256 by OpenSSL: an independent implementation of what is measured. */
const rs256 = [2048, 3072].map((bits) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  const message = `UniVault benchmark, RS256 with ${bits} bits`;
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    bits,
    key: { kty: 'RSA', n: jwk.n, e: jwk.e },
    message,
    signature: createSign('RSA-SHA256').update(message).sign(privateKey).toString('base64url'),
  };
});

const target = fileURLToPath(new URL('../src/bench/fixtures.ts', import.meta.url));
writeFileSync(
  target,
  `/**
 * SYNTHETIC credentials and signatures for the benchmark. GENERATED by bench/make-fixtures.mjs: do not edit.
 * Invented data; signed with throwaway RSA keys that were discarded, so no issuer's private key exists anywhere.
 */
import type { IssuerPublicJwk } from '../common/constants.js';

export interface CredentialFixture {
  issuer: string;
  vct: string;
  jwt: string;
  /** Without the portrait's, which portrait.ts makes. */
  disclosures: readonly string[];
  portraitIndex: number;
  portraitSalt: string;
  /** Every disclosable claim. */
  claimNames: readonly string[];
}

export interface Rs256Fixture {
  bits: number;
  key: { kty: string; n: string; e: string };
  message: string;
  /** Base64URL, made with OpenSSL. */
  signature: string;
}

export const ISSUER_JWK: IssuerPublicJwk = ${JSON.stringify(issuerJwk)};

export const EMPLOYMENT: CredentialFixture = ${JSON.stringify(employment)};

export const KYC: CredentialFixture = ${JSON.stringify(kyc)};

export const RS256: readonly Rs256Fixture[] = ${JSON.stringify(rs256)};
`,
);
console.log(`wrote ${target}; now run prettier on it`);
