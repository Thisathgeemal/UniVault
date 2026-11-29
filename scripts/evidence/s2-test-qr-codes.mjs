// Sprint 2 evidence: test QR codes for the wallet's scanner.
//
//   node scripts/evidence/s2-test-qr-codes.mjs [issuer base URL]
//   node scripts/evidence/s2-test-qr-codes.mjs http://192.168.1.3:4000
//
// Writes PNG files and index.html into docs/dev-log/evidence/test-qr/ (git-ignored). Open index.html on
// the PC and scan it with the phone. EVERY CODE IS FAKE: the pre-authorised codes are the visible text
// "FAKE-…", so nothing here can be redeemed. Uses the qrcode package of portal-ui.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'portal-ui/package.json'));
const QRCode = require('qrcode');

const base = (process.argv[2] || 'http://192.168.1.3:4000').replace(/\/+$/, '');
if (!/^https?:\/\/[^\s/]+$/.test(base)) {
  console.error('Usage: node scripts/evidence/s2-test-qr-codes.mjs http://<your LAN IP>:4000');
  process.exit(1);
}
const out = path.join(root, 'docs/dev-log/evidence/test-qr');

const PRE_AUTHORIZED = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';
const issuer = `${base}/api/v1/issuers/employer-a`;
const offer = (overrides = {}) => ({
  credential_issuer: issuer,
  credential_configuration_ids: ['EmploymentCredential'],
  grants: { [PRE_AUTHORIZED]: { 'pre-authorized_code': 'FAKE-CODE-FOR-TESTING-ONLY' } },
  ...overrides,
});
const link = (value) =>
  `openid-credential-offer://?credential_offer=${encodeURIComponent(JSON.stringify(value))}`;

const codes = [
  ['valid-offer', 'Valid offer (fake code): the summary screen', link(offer())],
  [
    'several-types',
    'Valid offer with an unknown type: shown as it is',
    link(offer({ credential_configuration_ids: ['KYCCredential', 'LibraryCard'] })),
  ],
  [
    'missing-grants',
    'Missing grants: "not a complete offer"',
    link({ ...offer(), grants: undefined }),
  ],
  [
    'http-issuer',
    'http issuer on the internet: refused in every build (a LAN http issuer is refused in production only)',
    link(offer({ credential_issuer: 'http://issuer.example.lk/api/v1/issuers/employer-a' })),
  ],
  [
    'tx-code',
    'Needs a one-time code (tx_code): not supported yet',
    link(
      offer({
        grants: {
          [PRE_AUTHORIZED]: {
            'pre-authorized_code': 'FAKE-CODE-FOR-TESTING-ONLY',
            tx_code: { length: 6, input_mode: 'numeric' },
          },
        },
      }),
    ),
  ],
  [
    'authorization-code',
    'Sign-in method only (authorization_code): not supported yet',
    link(offer({ grants: { authorization_code: { issuer_state: 'FAKE-STATE' } } })),
  ],
  // A QR code holds at most 2,953 bytes of text; only digits reach more than 4 KB.
  [
    'oversized',
    'Oversized (4,200 digits, over 4 KB): refused. Dense: fill the screen',
    '7'.repeat(4200),
  ],
  ['website', 'Plain website link: not an offer, and never opened', 'https://www.example.com/'],
  [
    'verification-request',
    'Verification request (openid4vp): coming soon',
    'openid4vp://?client_id=https%3A%2F%2Fverifier.example&request_uri=https%3A%2F%2Fverifier.example%2Frequest',
  ],
];

const escape = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

mkdirSync(out, { recursive: true });
const sections = [];
for (const [name, label, content] of codes) {
  const size = name === 'oversized' ? 900 : 480;
  const png = await QRCode.toBuffer(content, {
    errorCorrectionLevel: name === 'oversized' ? 'L' : 'M',
    margin: 4,
    width: size,
  });
  writeFileSync(path.join(out, `${name}.png`), png);
  const shown =
    content.length > 600 ? `${content.slice(0, 60)}… (${content.length} characters)` : content;
  sections.push(
    `<section><h2>${escape(label)}</h2><img src="${name}.png" width="${size}" height="${size}" alt="${escape(name)}"><p><code>${escape(shown)}</code></p></section>`,
  );
}
writeFileSync(
  path.join(out, 'index.html'),
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>UniVault test QR codes (fake)</title>
<style>body{font-family:sans-serif;max-width:960px;margin:2rem auto}section{margin:0 0 70vh}code{overflow-wrap:anywhere}</style>
<h1>UniVault test QR codes</h1><p>Every code is fake. Issuer: <code>${escape(issuer)}</code>. Scroll to one code at a time.</p>
${sections.join('\n')}</html>
`,
);
console.log(`${codes.length} QR codes and index.html written to ${path.relative(root, out)}`);
