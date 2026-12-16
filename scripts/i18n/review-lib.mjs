/**
 * The Sinhala review package of the wallet (Decision 092) and the portals (portal-core's shared texts and the
 * issuer portal's own, Decision 094; docs/i18n/review-guide.md): shared code of export-review.mjs and
 * import-review.mjs. APPS names each sheet's locale files, exports, sheet name and screens.
 *
 * - rows(): one row per string key (key, English, Sinhala, screen, max length hint, status, comment);
 * - CSV (RFC 4180, UTF-8 with BOM so Excel reads Sinhala) both ways;
 * - a minimal .xlsx writer (one sheet, no dependency: OOXML + zip with node:zlib);
 * - the si.ts editor: finds a key's string literal and its review markers, line by line (the file
 *   is Prettier-formatted: one key per line, the value on the same or the next line).
 *
 * Node 22.18+ (type stripping): the locale files are imported as they are.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

export const COLUMNS = [
  'key',
  'english',
  'sinhala',
  'screen',
  'max_length',
  'status',
  'reviewer_comment',
];
export const STATUSES = ['pending', 'approved', 'changed'];
export const MARKER = /\/\/\s*needs native-speaker review\b.*$/;

/** The screen or context of each top-level group of the wallet's strings (en.ts order). */
export const SCREENS = {
  app: 'App name (everywhere)',
  common: 'Shared buttons and states (every screen)',
  language: 'Settings → Language; onboarding, first step',
  nativePrompts: 'iOS system permission dialogs (shown by iOS, in the PHONE’s language)',
  appearance: 'Settings → Appearance',
  tabs: 'Tab bar at the bottom (very short)',
  status: 'Credential status badges',
  credentialTypes: 'Credential type names (cards, history, requests)',
  credentialCard: 'Credential card (Credentials tab)',
  lastChecked: '"Last checked" line on a card',
  lastCheckedLong: '"Last checked" line on the credential detail',
  detail: 'Credential detail screen',
  sampleData: 'Sample data (development builds only)',
  credentials: 'Credentials tab',
  scan: 'Scan tab (camera, permission)',
  paste: 'Scan → Paste a code',
  offer: 'Scan → a credential offer',
  share: 'Verification request → choosing what to share, the result',
  purposes: 'Verification request → why the organisation asks',
  request: 'Verification request → review screen',
  receive: 'Scan → receiving a credential',
  claims: 'Credential details (field names and values)',
  history: 'History tab and its entries',
  historySettings: 'Settings → History',
  sync: 'Status updates (banner, notices)',
  recovery: 'Settings → Lost phone recovery',
  settings: 'Settings tab',
  security: 'Settings → Security',
  biometrics: 'Biometric unlock (Settings, setup, the OS prompt title)',
  setupBiometrics: 'Setup → biometric step',
  lock: 'Lock screen',
  lockDelay: 'Settings → Security → Lock after leaving the app',
  auth: 'PIN or biometric check before sensitive actions',
  onboarding: 'Onboarding (first start)',
  setup: 'Setup → PIN',
  startup: 'Start-up problems (Recovery screen)',
  pin: 'PIN pad',
  about: 'Settings → About',
  uiKit: 'UI kit (development builds only)',
  verifier: 'Who is asking (verifier identity card)',
  toast: 'Short notices at the bottom',
  ago: 'Relative times ("5 minutes ago")',
  stale: '"May be out of date" marker',
  offline: 'Offline notices',
  diagnostics: 'Diagnostics (development builds only)',
  errors: 'Error screens',
  notFound: 'Page not found',
};

/** portal-core's shared texts (both portals): the screen or context of each top-level group. */
export const PORTAL_CORE_SCREENS = {
  app: 'Portal names (browser tab, top bar)',
  common: 'Shared buttons and states (every portal page)',
  language: 'Language choice (login page, Settings)',
  login: 'Sign-in page',
  session: 'Session notices (signed out, expired)',
  errors: 'Error messages and error pages',
  header: 'Top bar (account, Sign out)',
  nav: 'Side menu: shared items',
  roles: 'Staff roles (top bar, profile, staff list)',
  settings: 'Settings page (profile, language)',
  staff: 'Staff page (administrators)',
};

/** The issuer portal's own texts: the screen or context of each top-level group. */
export const ISSUER_PORTAL_SCREENS = {
  app: 'Issuer portal name',
  common: 'Issuer portal: shared words',
  login: 'Sign-in page (issuer portal)',
  nav: 'Side menu (issuer portal)',
  issuerTypes: 'Organisation types (employer, bank)',
  dashboard: 'Dashboard',
  holders: 'Holders: list, register, edit, detail (field names, errors)',
  issuance: 'Issue a credential (4 steps)',
  credentials: 'Credentials: table, detail, revoke, reissue',
  offer: 'Wallet offer (QR code page)',
  recovery: 'Lost-phone recovery cases',
  credentialTypes: 'Credential type names',
  issuerKeys: 'Issuer keys (administrators)',
  notifications: 'Wallet notification totals (administrators)',
  landing: 'Front page (before sign-in)',
  getStarted: 'Get started page (before sign-in)',
};

/**
 * The review sheets: locale folder (from the repository root), the exports of en.ts / si.ts, the sheet (file)
 * name and the screens. The verifier portal is not here yet (TODO, Decision 094).
 */
export const APPS = {
  wallet: {
    locales: 'wallet/src/i18n/locales',
    enExport: 'en',
    siExport: 'si',
    sheet: 'wallet-strings',
    screens: SCREENS,
  },
  'portal-core': {
    locales: 'portal-core/src/i18n/locales',
    enExport: 'sharedEn',
    siExport: 'sharedSi',
    sheet: 'portal-core-strings',
    screens: PORTAL_CORE_SCREENS,
  },
  'issuer-portal': {
    locales: 'issuer-portal/src/i18n/locales',
    enExport: 'en',
    siExport: 'si',
    sheet: 'issuer-portal-strings',
    screens: ISSUER_PORTAL_SCREENS,
  },
};

/** The APPS entry of a name, or an error listing the names. */
export function appOf(name) {
  const app = APPS[name];
  if (!app) throw new Error(`unknown app "${name}" (${Object.keys(APPS).join(', ')})`);
  return app;
}

/** The leaves of a message tree, in order: [key, text]. */
export function leaves(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value]] : leaves(value, `${prefix}${key}.`),
  );
}

/** {{name}} placeholders and $t() nesting of a text, sorted (what must survive translation). */
export const placeholders = (text) => (text.match(/{{\s*[\w.]+\s*}}|\$t\([^)]*\)/g) ?? []).sort();
export const samePlaceholders = (a, b) =>
  placeholders(a).join('\u0000') === placeholders(b).join('\u0000');

/** A length hint where space is tight: the tab bar, titles, labels, buttons; else ''. */
export function maxLengthHint(key, english) {
  const leaf = key.split('.').at(-1);
  if (key.startsWith('tabs.')) return '12';
  if (
    key.startsWith('common.') ||
    /(title|Title|label|Label|button|Button)(_one|_other)?$/.test(leaf)
  ) {
    return String(Math.max(12, Math.ceil(english.length * 1.5)));
  }
  return '';
}

/** Imports a locale file (TypeScript) and returns its export `name`. */
export async function loadLocale(path, name) {
  const module = await import(`${pathToFileURL(path).href}?v=${Date.now()}`);
  return module[name];
}

/** One row per key of en, with si's text, in en.ts order; screens = the app's (default: the wallet's). */
export function rows(en, si, screens = SCREENS) {
  const sinhala = new Map(leaves(si));
  return leaves(en).map(([key, english]) => ({
    key,
    english,
    sinhala: sinhala.get(key) ?? '',
    screen: screens[key.split('.')[0]] ?? '',
    max_length: maxLengthHint(key, english),
    status: 'pending',
    reviewer_comment: '',
  }));
}

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────

const csvField = (value) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** CSV text: UTF-8 BOM (Excel), a header row, LF line ends. */
export function toCsv(records) {
  const lines = [
    COLUMNS.join(','),
    ...records.map((r) => COLUMNS.map((c) => csvField(r[c] ?? '')).join(',')),
  ];
  return `\uFEFF${lines.join('\n')}\n`;
}

/** Parses RFC 4180 CSV (quoted fields, doubled quotes, line breaks in quotes; BOM ignored). */
export function parseCsv(text) {
  const input = text.replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      record.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += c;
  }
  if (quoted) throw new Error('CSV: a quoted field is not closed');
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records.filter((r) => !(r.length === 1 && r[0] === ''));
}

/** The review rows of a CSV, checked against COLUMNS (any order, extra columns ignored). */
export function readReviewCsv(text) {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new Error('CSV: empty file');
  const index = Object.fromEntries(header.map((name, i) => [name.trim().toLowerCase(), i]));
  const missing = COLUMNS.filter((c) => !(c in index));
  if (missing.length) throw new Error(`CSV: missing column(s): ${missing.join(', ')}`);
  return body.map((cells, i) => ({
    line: i + 2,
    ...Object.fromEntries(COLUMNS.map((c) => [c, cells[index[c]] ?? ''])),
  }));
}

// ── XLSX (one sheet; Office Open XML in a zip) ───────────────────────────────────────────────

const xml = (value) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // characters XML 1.0 does not allow
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const column = (i) => String.fromCharCode(65 + i);

function sheetXml(records) {
  const widths = [34, 60, 60, 34, 12, 12, 40];
  const cell = (ref, value, style) =>
    `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  const header = `<row r="1">${COLUMNS.map((c, i) => cell(`${column(i)}1`, c, 1)).join('')}</row>`;
  const body = records
    .map(
      (r, n) =>
        `<row r="${n + 2}">${COLUMNS.map((c, i) => cell(`${column(i)}${n + 2}`, r[c] ?? '', 2)).join('')}</row>`,
    )
    .join('');
  const last = records.length + 1;
  const statusColumn = column(COLUMNS.indexOf('status'));
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${header}${body}</sheetData>` +
    `<autoFilter ref="A1:${column(COLUMNS.length - 1)}${last}"/>` +
    `<dataValidations count="1"><dataValidation type="list" allowBlank="0" showErrorMessage="1" sqref="${statusColumn}2:${statusColumn}${last}"><formula1>"${STATUSES.join(',')}"</formula1></dataValidation></dataValidations>` +
    '</worksheet>'
  );
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F2"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

/** The .xlsx bytes of the review rows (one sheet, named after the app's file: "wallet-strings" by default). */
export function toXlsx(records, sheet = 'wallet-strings') {
  const files = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${sheet}" sheetId="1" r:id="rId1"/></sheets>` +
        `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheet}'!$A$1:$` +
        `${column(COLUMNS.length - 1)}$${records.length + 1}</definedName></definedNames></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ],
    ['xl/worksheets/sheet1.xml', sheetXml(records)],
    ['xl/styles.xml', STYLES],
  ];
  return zip(files.map(([name, text]) => [name, Buffer.from(text, 'utf8')]));
}

/** A zip archive (deflate), with a fixed date so the same rows give the same bytes. */
export function zip(entries) {
  const DOS_TIME = 0;
  const DOS_DATE = ((1980 - 1980) << 9) | (1 << 5) | 1; // 1980-01-01
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// ── si.ts editor ─────────────────────────────────────────────────────────────────────────────

/** A property name: 'quoted' (anything but the quote), "quoted" or bare. */
const KEY = String.raw`(?:'([^']+)'|"([^"]+)"|([\w$]+))`;
const keyOf = (match) => match[1] ?? match[2] ?? match[3];

/** Reads a JS string literal at text[start] ('…', "…" or `…` without ${}); returns its end and value. */
function readLiteral(text, start) {
  const quote = text[start];
  if (!`'"\``.includes(quote)) return null;
  let value = '';
  for (let i = start + 1; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      const next = text[i + 1];
      const escapes = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '`': '`' };
      value += escapes[next] ?? next;
      i += 1;
    } else if (c === quote) return { end: i + 1, value };
    else if (quote === '`' && c === '$' && text[i + 1] === '{') return null;
    else value += c;
  }
  return null;
}

/**
 * Every string key of a Prettier-formatted locale file: its literal's line and columns, the key's
 * line, and its review markers (a comment after the value, or a marker line right above the key).
 */
export function locateKeys(source) {
  const lines = source.split('\n');
  const found = new Map();
  const stack = [];
  let started = false;
  let inBlock = false;
  let pending = null; // a key whose value is on the next line
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    const trimmed = line.trim();
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlock = true;
      continue;
    }
    if (!started) {
      if (/=\s*\{\s*$/.test(trimmed)) started = true;
      continue;
    }
    if (trimmed === '' || trimmed.startsWith('//')) continue;
    if (pending) {
      const at = line.indexOf(trimmed[0]);
      const literal = readLiteral(line, at);
      if (!literal) throw new Error(`line ${n + 1}: expected the value of ${pending.key}`);
      found.set(pending.key, {
        ...pending,
        valueLine: n,
        start: at,
        end: literal.end,
        value: literal.value,
      });
      pending = null;
      continue;
    }
    if (/^\}[,;]?\s*(\/\/.*)?$/.test(trimmed)) {
      if (stack.length === 0) break; // the end of the object
      stack.pop();
      continue;
    }
    const open = new RegExp(`^${KEY}:\\s*\\{\\s*(\\/\\/.*)?$`).exec(trimmed);
    if (open) {
      stack.push(keyOf(open));
      continue;
    }
    const leaf = new RegExp(`^${KEY}:\\s*(.*)$`).exec(trimmed);
    if (!leaf) throw new Error(`line ${n + 1}: not understood: ${trimmed}`);
    const key = [...stack, keyOf(leaf)].join('.');
    const entry = { key, keyLine: n };
    if (leaf[4] === '') {
      pending = entry;
      continue;
    }
    // where the value starts: after the key and colon (never a search for the text)
    const at = line.indexOf(trimmed) + leaf[0].length - leaf[4].length;
    if (leaf[4].startsWith('{')) {
      // a one-line object: { v1: '…', v2: '…' },
      let i = at + 1;
      for (;;) {
        const rest = line.slice(i);
        const member = new RegExp(`^\\s*${KEY}:\\s*`).exec(rest);
        if (!member) break;
        const start = i + member[0].length;
        const literal = readLiteral(line, start);
        if (!literal)
          throw new Error(
            `line ${n + 1}: the value of ${key}.${keyOf(member)} is not a plain string`,
          );
        found.set(`${key}.${keyOf(member)}`, {
          key: `${key}.${keyOf(member)}`,
          keyLine: n,
          valueLine: n,
          start,
          end: literal.end,
          value: literal.value,
        });
        i = literal.end;
        const comma = /^\s*,/.exec(line.slice(i));
        if (comma) i += comma[0].length;
      }
      if (!/^\s*\},?\s*(\/\/.*)?$/.test(line.slice(i)))
        throw new Error(`line ${n + 1}: not understood: ${trimmed}`);
      continue;
    }
    const literal = readLiteral(line, at);
    if (!literal) throw new Error(`line ${n + 1}: the value of ${key} is not a plain string`);
    found.set(key, { ...entry, valueLine: n, start: at, end: literal.end, value: literal.value });
  }
  return found;
}

/** A value as a single-quoted literal (Prettier keeps or re-quotes it). */
export const quote = (value) =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

/**
 * Applies reviewed rows to the source of si.ts. `changes`: key → new Sinhala text (the reviewer's);
 * `approved`: keys whose text stays. Both lose their review markers (inline, or a marker line right
 * above the key). Returns the new source; the caller checks and formats it.
 */
export function applyReview(source, { changes = new Map(), approved = new Set() }) {
  const keys = locateKeys(source);
  const lines = source.split('\n');
  const drop = new Set();
  for (const key of [...changes.keys(), ...approved]) {
    const at = keys.get(key);
    if (!at) throw new Error(`si.ts has no key ${key}`);
    if (changes.has(key)) {
      const line = lines[at.valueLine];
      lines[at.valueLine] = line.slice(0, at.start) + quote(changes.get(key)) + line.slice(at.end);
    }
    for (const n of new Set([at.keyLine, at.valueLine])) {
      lines[n] = lines[n].replace(/\s*\/\/\s*needs native-speaker review\b.*$/, '');
    }
    // a marker line right above the key, unless it covers other keys too (a one-line object)
    const above = at.keyLine - 1;
    const alone = [...keys.values()].filter((k) => k.keyLine === at.keyLine).length === 1;
    if (alone && above > 0 && /^\s*\/\/\s*needs native-speaker review\b/.test(lines[above])) {
      drop.add(above);
    }
  }
  return lines.filter((_, n) => !drop.has(n)).join('\n');
}

/** Counts the review markers of a source (the file header excepted). */
export const markerCount = (source) =>
  source
    .split('\n')
    .slice(1)
    .filter((line) => MARKER.test(line)).length;

export const readText = (path) => readFileSync(path, 'utf8');
