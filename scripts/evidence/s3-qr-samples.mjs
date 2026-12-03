// EVIDENCE ONLY: synthetic QR codes that the wallet's scanner must REFUSE (src/scan/classify.ts), for
// docs/dev-log/evidence/s3-qr-scanner-guide.md. Written to scripts/evidence/out/ (git-ignored). No real host but
// example.com, no secret: nothing here can be redeemed or answered. Uses the qrcode package of portal-ui (no new
// dependency).
//
//   node scripts/evidence/s3-qr-samples.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'portal-ui/package.json'));
const QRCode = require('qrcode');

const CLIENT_ID = encodeURIComponent(
  'verifier_attestation:https://example.com/api/v1/verifiers/demo',
);
const REQUEST_URI = encodeURIComponent('https://example.com/api/v1/verifications/SAMPLE/request');

/** file name → [the text in the code, what the wallet must say (reason of the classifier)] */
export const SAMPLES = {
  'plain-link': ['https://example.com/', 'not_univault_code'],
  'missing-request-uri': [`openid4vp://?client_id=${CLIENT_ID}`, 'request_malformed'],
  'request-by-value': [
    `openid4vp://?client_id=${CLIENT_ID}&request=eyJhbGciOiJub25lIn0.eyJzYW1wbGUiOnRydWV9.`,
    'request_by_value_unsupported',
  ],
  'http-request-uri': [
    `openid4vp://?client_id=${CLIENT_ID}&request_uri=${encodeURIComponent('http://example.com/request')}`,
    'request_uri_insecure',
  ],
  'duplicate-client-id': [
    `openid4vp://?client_id=${CLIENT_ID}&client_id=${CLIENT_ID}&request_uri=${REQUEST_URI}`,
    'duplicate_parameter',
  ],
  'plain-text': ['Hello from example.com – not a UniVault code', 'not_univault_code'],
};

const out = path.join(root, 'scripts/evidence/out');
mkdirSync(out, { recursive: true });
const index = [];
for (const [name, [text, reason]] of Object.entries(SAMPLES)) {
  const file = path.join(out, `s3-qr-${name}.png`);
  await QRCode.toFile(file, text, { errorCorrectionLevel: 'M', margin: 4, scale: 8 });
  index.push(`s3-qr-${name}.png  →  ${reason}`);
}
writeFileSync(path.join(out, 's3-qr-samples.txt'), `${index.join('\n')}\n`);
console.log(
  `Wrote ${index.length} QR codes to scripts/evidence/out/ (git-ignored):\n  ${index.join('\n  ')}`,
);
