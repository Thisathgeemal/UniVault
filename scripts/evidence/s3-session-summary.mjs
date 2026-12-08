/**
 * EVIDENCE ONLY (read-only): one verification session as a Markdown block to paste into a test report
 * (docs/testing/e2e/employment-e2e-test-report.md, docs/dev-log/evidence/s3-e2e-employment-guide.md).
 *
 *   npm run evidence:session-summary -- <reference>                       (repository root; backend/.data/univault)
 *   npm run evidence:session-summary -- <reference> --db pglite://<folder> --port 4000
 *   npm run evidence:session-summary -- <reference> --db postgres://user@host/db   (password from PGPASSWORD)
 *
 * <reference> = the 8 characters the verifier portal shows ("Reference 1C26A0F3"; case does not matter).
 *
 * With PGlite (the development default) STOP THE BACKEND FIRST: the embedded database is single-process. The script
 * refuses to run while something answers on --port (default 4000), like analytics:verify-chain. It never migrates, never
 * writes, never reads .env, a key file or the passphrase.
 *
 * It prints the session's template and version, the organisation's display name, its times in Asia/Colombo (+05:30),
 * the outcome, the five checks (status and reason codes), the status evidence, the NAMES of the disclosed claims (from
 * the template and the result-view audit: nothing is decrypted), timings and event types from verification_events, and
 * the hash-chain check of the organisation's events. NEVER a claim value, token, nonce, state, request handle, key,
 * network hint or staff id.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { findTemplate } from '../../claims-validation/dist/templates.js';
import { createDatabase, PGLITE_PREFIX } from '../../backend/src/db/client.ts';
import { backendIsRunning } from '../../backend/src/lib/backend-running.ts';
import { verifyEventChains } from '../../backend/src/services/verification-events.ts';

const CHECK_ORDER = [
  'issuer_signature',
  'credential_integrity',
  'holder_binding',
  'revocation_status',
  'policy',
];
const USAGE =
  'Usage: npm run evidence:session-summary -- <8-character reference> [--db pglite://<folder> | postgres://…] [--port 4000]';

function parse(argv) {
  const options = { db: 'pglite://./backend/.data/univault', port: 4000, reference: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--db' || arg === '--port') {
      const value = argv[(i += 1)];
      if (value === undefined) return null;
      if (arg === '--db') options.db = value;
      else options.port = Number(value);
    } else if (options.reference === null) options.reference = arg;
    else return null;
  }
  if (!/^[0-9a-f]{8}$/i.test(options.reference ?? '') || !Number.isInteger(options.port))
    return null;
  options.reference = options.reference.toLowerCase();
  return options;
}

/** 2026-12-07 14:03:21 +05:30 (Asia/Colombo has no daylight saving time). */
export const colombo = (date) =>
  date
    ? `${new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 19).replace('T', ' ')} +05:30`
    : '–';
const ms = (value) => (value === null || value === undefined ? '–' : `${value} ms`);
const code = (value) => (value ? `\`${value}\`` : '–');
const row = (...cells) => `| ${cells.join(' | ')} |`;

/** The summary as Markdown lines; `undefined` when no (or more than one) session has this reference. */
export async function summarise(db, reference, now = new Date()) {
  const sessions = await db.query.verificationSessions.findMany({
    where: (s, { sql }) => sql`${s.id}::text LIKE ${`${reference}%`}`,
    columns: {
      id: true,
      organisationId: true,
      templateId: true,
      templateVersion: true,
      status: true,
      fetches: true,
      createdAt: true,
      expiresAt: true,
      requestRetrievedAt: true,
      responseReceivedAt: true,
      completedAt: true,
      outcomeReasonCode: true,
    },
    limit: 2,
  });
  if (sessions.length !== 1) return { found: sessions.length };
  const [session] = sessions;
  const sessionId = session.id;

  const [organisation, profile, result, disclosure, views, events, chains] = await Promise.all([
    db.query.organisations.findFirst({
      where: (o, { eq }) => eq(o.id, session.organisationId),
      columns: { id: true, name: true },
    }),
    db.query.verifierProfiles.findFirst({
      where: (p, { eq }) => eq(p.organisationId, session.organisationId),
      columns: { displayName: true, verificationStatus: true },
    }),
    db.query.verificationResults.findFirst({ where: (r, { eq }) => eq(r.sessionId, sessionId) }),
    // existence and retention only: the ciphertext column is never selected
    db.query.verificationDisclosures.findFirst({
      where: (d, { eq }) => eq(d.sessionId, sessionId),
      columns: { expiresAt: true },
    }),
    db.query.verificationResultViews.findMany({
      where: (v, { eq }) => eq(v.sessionId, sessionId),
      columns: { claimNames: true, viewedAt: true, disclosures: true },
      orderBy: (v, { asc }) => [asc(v.viewedAt)],
    }),
    db.query.verificationEvents.findMany({
      where: (e, { eq }) => eq(e.sessionId, sessionId),
      columns: {
        occurredAt: true,
        eventType: true,
        outcome: true,
        reasonCodes: true,
        fetchAfterCreateMs: true,
        responseAfterFetchMs: true,
        verificationDurationMs: true,
        handlingMs: true,
        requestObjectMs: true,
        requestFetchCount: true,
        devicePlatform: true,
        walletVersion: true,
      },
      orderBy: (e, { asc }) => [asc(e.occurredAt), asc(e.chainSeq)],
    }),
    verifyEventChains(db),
  ]);
  const template = findTemplate(session.templateId, session.templateVersion);
  const issuer = result?.issuerOrgId
    ? await db.query.organisations.findFirst({
        where: (o, { eq }) => eq(o.id, result.issuerOrgId),
        columns: { name: true },
      })
    : null;

  const ref = reference.toUpperCase();
  const lines = [];
  const out = (line = '') => lines.push(line);

  out(`#### Session summary: reference ${ref}`);
  out();
  out(
    `_Generated ${colombo(now)} by \`npm run evidence:session-summary -- ${ref}\`. Names, codes and times only: no claim values, tokens, nonces or keys._`,
  );
  out();
  out(row('Field', 'Value'));
  out(row('---', '---'));
  out(row('Reference', ref));
  out(
    row(
      'Template',
      `${template ? template.name.en : '(unknown)'} (\`${session.templateId}\` v${session.templateVersion})`,
    ),
  );
  out(
    row(
      'Organisation',
      `${profile?.displayName ?? organisation?.name ?? '(unknown)'} (\`${session.organisationId}\`, ${profile?.verificationStatus ?? 'no profile'} now)`,
    ),
  );
  out(row('Created', colombo(session.createdAt)));
  out(
    row(
      'Request retrieved',
      `${colombo(session.requestRetrievedAt)} (fetches: ${session.fetches})`,
    ),
  );
  out(row('Response received', colombo(session.responseReceivedAt)));
  out(row('Completed', colombo(session.completedAt)));
  out(row('Expires / expired at', colombo(session.expiresAt)));
  out(
    row(
      'Outcome',
      `**${session.status}**${result ? ` (result: ${result.outcome})` : ''}, reason ${code(session.outcomeReasonCode)}`,
    ),
  );
  if (result) {
    out(row('Credential type', code(result.credentialType)));
    out(row('Issuer', issuer ? `${issuer.name} (\`${result.issuerOrgId}\`)` : '–'));
    out(row('Verified at', colombo(result.verifiedAt)));
  }

  out();
  out('**Checks**');
  out();
  if (!result) out('No result: no presentation was checked for this session.');
  else {
    out(row('#', 'Check', 'Status', 'Reason code', 'Failed sub-checks'));
    out(row('---', '---', '---', '---', '---'));
    const byId = new Map(result.checks.map((c) => [c.id, c]));
    CHECK_ORDER.forEach((id, i) => {
      const check = byId.get(id);
      const failed = (check?.subChecks ?? [])
        .filter((s) => s.status === 'failed')
        .map((s) => `${s.id} ${code(s.reasonCode)}`);
      out(
        row(
          String(i + 1),
          `\`${id}\``,
          check?.status ?? '(missing)',
          code(check?.reasonCode),
          failed.join(', ') || '–',
        ),
      );
    });
    out();
    out(`First failure: ${code(result.firstFailureCode)}`);
  }

  out();
  out('**Status evidence (at the time of verification)**');
  out();
  if (!result || result.statusResult === null)
    out(
      result
        ? 'Not recorded: the status was not checked, or the result predates migration 0023 (Decision 061).'
        : 'None: no presentation was checked.',
    );
  else
    out(
      `Result \`${result.statusResult}\`, source \`${result.statusSource ?? '–'}\`, checked at ${colombo(result.statusCheckedAt)}, age ${result.statusAgeSeconds ?? '–'} s, limit ${result.statusMaxAgeSeconds} s.`,
    );

  out();
  out('**Disclosed claims (names only; nothing decrypted)**');
  out();
  const required = template?.attributes.filter((a) => a.required).map((a) => a.path[0]) ?? [];
  const optional = template?.attributes.filter((a) => !a.required).map((a) => a.path[0]) ?? [];
  const shown = views.filter((v) => v.disclosures === 'shown' || v.disclosures === null).at(-1);
  const asked = `- Asked for by the template: required ${required.map((n) => `\`${n}\``).join(', ') || '–'}; optional ${optional.map((n) => `\`${n}\``).join(', ') || 'none'}`;
  if (!result) out('None: no presentation was accepted or rejected for this session.');
  else if (result.outcome !== 'accepted') {
    out(asked);
    out('- None stored: claims are kept for accepted results only (Decision 043).');
    // A value rule (an attribute's `expected`, e.g. age_over_18 === true) names the claim and the rule, never the value
    const valueRule = result.checks
      .find((c) => c.id === 'policy')
      ?.subChecks?.find((s) => s.id === 'claim_values' && s.status === 'failed');
    if (valueRule) {
      const rules = template?.attributes.filter((a) => a.expected !== undefined) ?? [];
      out(
        `- Value rule failed: ${rules.map((a) => `\`${a.path[0]}\` must be \`${JSON.stringify(a.expected)}\``).join(', ') || '(the template has none now)'} → ${code(valueRule.reasonCode)} (sub-check \`claim_values\`); the presented value is not stored`,
      );
    }
  } else {
    out(asked);
    out(
      shown
        ? `- Shown to staff (result-view audit, ${colombo(shown.viewedAt)}): ${shown.claimNames.map((n) => `\`${n}\``).join(', ')}`
        : `- Not viewed yet: accepted ⇒ every required claim was disclosed and nothing else (policy, \`extra_claim\`)${optional.length ? '; which optional ones: open the result once' : ''}`,
    );
    if (shown && optional.length) {
      const left = optional.filter((n) => !shown.claimNames.includes(n));
      out(
        `- Optional: ${optional.map((n) => `\`${n}\` ${left.includes(n) ? 'not shared (optional)' : 'shared'}`).join(', ')}`,
      );
    }
    out(
      `- Stored (encrypted): ${disclosure ? `yes, deleted after ${colombo(disclosure.expiresAt)}` : 'no longer (retention over) or never'}`,
    );
    out(`- Result views: ${views.length}`);
  }

  out();
  out('**Timings (verification_events)**');
  out();
  const first = (type) => events.find((e) => e.eventType === type);
  const finished = events.find((e) => e.eventType === 'verified' || e.eventType === 'rejected');
  const retrieved = events.filter((e) => e.eventType === 'request_retrieved');
  out(row('Measure', 'Value'));
  out(row('---', '---'));
  out(
    row(
      'Request fetched after create',
      `${ms(first('request_retrieved')?.fetchAfterCreateMs)}${retrieved.length > 1 ? ` (fetched ${retrieved.length} times)` : ''}`,
    ),
  );
  out(row('Response after fetch', ms(first('response_received')?.responseAfterFetchMs)));
  out(row('Verification duration', ms(finished?.verificationDurationMs)));
  // NFR-07 server timings (event schema version 2, Decision 067): '–' for sessions recorded before migration 0025
  out(row('Request object built (server)', ms(first('request_retrieved')?.requestObjectMs)));
  out(
    row(
      'Answer handled (server)',
      ms((finished ?? events.find((e) => e.eventType === 'declined'))?.handlingMs),
    ),
  );
  const device = events.find((e) => e.devicePlatform);
  out(
    row(
      'Wallet (device hint)',
      device
        ? `${device.devicePlatform}${device.walletVersion ? `/${device.walletVersion}` : ''}`
        : '–',
    ),
  );

  out();
  out('**Events in order**');
  out();
  if (events.length === 0) out('No verification events for this session.');
  else {
    out(row('#', 'Time (+05:30)', 'Event type', 'Outcome', 'Reason codes'));
    out(row('---', '---', '---', '---', '---'));
    events.forEach((e, i) =>
      out(
        row(
          String(i + 1),
          colombo(e.occurredAt),
          `\`${e.eventType}\``,
          e.outcome ?? '–',
          e.reasonCodes.length ? e.reasonCodes.map((c) => `\`${c}\``).join(', ') : '–',
        ),
      ),
    );
  }

  out();
  const chainKey = `org:${session.organisationId}`;
  const chain = chains.find((c) => c.chainKey === chainKey);
  out(`**Hash chain \`${chainKey}\`** (\`analytics:verify-chain\` for this organisation)`);
  out();
  out(
    !chain
      ? 'No chain for this organisation (no events yet).'
      : chain.ok
        ? `OK: ${chain.events} events after the checkpoint recomputed, sequence and hashes intact.`
        : `BROKEN: ${chain.problem}${chain.brokenEventId ? ` at event ${chain.brokenEventId}` : ''} (${chain.events} events fine before it).`,
  );
  return { found: 1, lines, chainOk: chain ? chain.ok : true };
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (!options) {
    console.error(USAGE);
    return 2;
  }
  if (options.db.startsWith(PGLITE_PREFIX)) {
    if (options.db === 'pglite://memory') {
      console.error(USAGE);
      return 2;
    }
    const folder = resolve(options.db.slice(PGLITE_PREFIX.length));
    if (!existsSync(folder)) {
      console.error(`No database folder at ${folder} (pass --db pglite://<folder>).`);
      return 2;
    }
    if (await backendIsRunning(options.port)) {
      console.error(
        `The backend answers on port ${options.port}: stop it first (the embedded PGlite database is single-process).`,
      );
      return 2;
    }
  } else if (!/^postgres(ql)?:\/\//.test(options.db)) {
    console.error(USAGE);
    return 2;
  }
  let database;
  try {
    database = await createDatabase(options.db);
    const summary = await summarise(database.db, options.reference);
    if (summary.found !== 1) {
      console.error(
        summary.found === 0
          ? `No verification session with the reference ${options.reference.toUpperCase()}.`
          : `More than one session starts with ${options.reference.toUpperCase()}: not a unique reference.`,
      );
      return 1;
    }
    console.log(summary.lines.join('\n'));
    return summary.chainOk ? 0 : 1;
  } catch (error) {
    // a driver error's message may quote SQL: print its class only
    console.error(
      `The summary could not be read (${error?.constructor?.name ?? 'Error'}). Is the database there and migrated (0024)?`,
    );
    return 1;
  } finally {
    await database?.close();
  }
}

process.exitCode = await main();
