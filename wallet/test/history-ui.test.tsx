/**
 * The History screens (Decision 090): the list (days, badges, search, filters, empty state), an entry's page (verifier
 * snapshot, purpose, credential and issuer, time, shared and withheld names, result and reason, reference, View this
 * credential, Delete), Settings → History (retention, Clear all with the app's dialog), Sinhala, and offline: this file
 * is in test/no-network.ts, so any request fails the test.
 */
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { join } from 'node:path';
import * as appInfo from '../src/config/app-info';
import type { NewHistoryEntry, NotSentReason } from '../src/history/entry';
import { NOT_SENT_REASONS } from '../src/history/entry';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { formatDateTime } from '../src/lib/format';
import { ROUTES } from '../src/navigation/routes';
import * as vault from '../src/vault/vault';
import { DECLINED, newEntry, notSent, VERIFIER } from './history-helpers';
import { newRecord } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(() => {
  jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(false);
});
afterEach(async () => {
  jest.restoreAllMocks();
  await i18n.changeLanguage('en');
});
const HIDDEN = { includeHiddenElements: true };
/** The stored entries, read inside act() (the screens follow the vault's changes). */
async function storedEntries() {
  let entries: Awaited<ReturnType<typeof vault.activity>> = [];
  await act(async () => {
    entries = await vault.activity();
  });
  return entries;
}

/** Writes entries as earlier sessions did, then leaves the vault closed. */
async function recordedEntries(...entries: NewHistoryEntry[]): Promise<string[]> {
  vault.openVault();
  const ids: string[] = [];
  for (const entry of entries) ids.push((await vault.recordActivity(entry)).entry.id);
  vault.closeVault();
  return ids;
}
const open = (url: string) => renderRouter(APP_DIR, { initialUrl: url });
const row = (id: string) => within(screen.getByTestId(`history-${id}`));
async function openEntry(entry: NewHistoryEntry) {
  const [id] = await recordedEntries(entry);
  await open(ROUTES.historyEntry(id!));
  await screen.findByTestId('history-entry-result', {}, SLOW);
  return id!;
}

describe('the list', () => {
  it('empty: what history shows and that it stays on this phone; a link to its settings', async () => {
    await open(ROUTES.history);
    expect(await screen.findByTestId('history-empty', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.history.emptyTitle)).toBeOnTheScreen();
    expect(screen.getByText(en.history.emptyMessage)).toBeOnTheScreen();
    expect(en.history.emptyMessage).toMatch(/stays on this phone/);
    expect(screen.queryByTestId('history-filters')).toBeNull();
    await user().press(screen.getByTestId('history-settings-link'));
    expect(screen).toHavePathname(ROUTES.historySettings);
  });

  it('every result has its badge (word + icon), grouped by day: Today, Yesterday, then the date', async () => {
    const ids = await recordedEntries(
      newEntry({ createdAt: ago(20 * DAY) }),
      newEntry({ outcome: 'not_accepted', createdAt: ago(DAY + 60_000) }),
      newEntry({ outcome: 'delivered_unknown', createdAt: ago(3 * 60_000) }),
      newEntry({ outcome: null, createdAt: ago(2 * 60_000) }),
      { ...DECLINED, createdAt: ago(60_000) },
      { ...notSent('network'), createdAt: ago(1000) },
    );
    await open(ROUTES.history);
    await screen.findByTestId(`history-${ids[0]}`, {}, SLOW);
    const words = [
      en.history.badges.accepted,
      en.history.badges.not_accepted,
      en.history.badges.delivered,
      en.history.badges.unconfirmed,
      en.history.badges.declined,
      en.history.badges.not_sent,
    ];
    ids.forEach((id, i) => expect(row(id).getByLabelText(words[i]!)).toBeOnTheScreen());
    const days = screen.getAllByTestId(/^history-day-/);
    expect(days).toHaveLength(3);
    expect(within(days[0]!).getByText(en.history.today)).toBeOnTheScreen();
    // depending on the time of day, "1 day + 1 minute ago" is yesterday (or two days ago just after midnight)
    expect(within(days[2]!).queryByText(en.history.today)).toBeNull();
    expect(screen.getByText(en.history.onThisPhone)).toBeOnTheScreen();
  });

  it('a row: the verifier (with the verified mark as it was then), the type and time, read as one sentence', async () => {
    const [verified, unverified] = await recordedEntries(
      newEntry(),
      newEntry({ verifier: { ...VERIFIER, verifiedStatus: 'unverified' } }),
    );
    await open(ROUTES.history);
    const first = await screen.findByTestId(`history-${verified}`, {}, SLOW);
    // decorative (the row's label says "Verified by UniVault")
    expect(screen.getByTestId(`history-${verified}-verified`, HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId(`history-${unverified}-verified`, HIDDEN)).toBeNull();
    expect(first.props.accessibilityRole).toBe('button');
    expect(first.props.accessibilityLabel).toMatch(
      /^Zyx Verifier, Verified by UniVault, Employment credential · \d\d:\d\d, Accepted$/,
    );
    await user().press(first);
    expect(screen).toHavePathname(ROUTES.historyEntry(verified!));
  });

  it('search by verifier name (local) and filters by result and credential type; nothing matches: clear', async () => {
    const [work, bank, declined] = await recordedEntries(
      newEntry(),
      newEntry({
        verifier: { ...VERIFIER, displayName: 'Bank A', displayNameSi: null, legalName: null },
        credentials: [{ type: 'KYCCredential', issuerName: 'Bank A', vaultId: null }],
        template: { id: 'kyc-verification', version: 2 },
      }),
      DECLINED,
    );
    await open(ROUTES.history);
    await screen.findByTestId(`history-${work}`, {}, SLOW);
    const u = user();
    await u.type(screen.getByTestId('history-search'), 'bank');
    expect(screen.getByTestId(`history-${bank}`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`history-${work}`)).toBeNull();
    expect(screen.queryByTestId(`history-${declined}`)).toBeNull();
    await u.clear(screen.getByTestId('history-search'));
    // result
    const declinedChip = screen.getByTestId('history-filter-result-declined');
    expect(declinedChip.props.accessibilityRole).toBe('radio');
    await u.press(declinedChip);
    expect(screen.getByTestId('history-filter-result-declined').props.accessibilityState).toEqual({
      checked: true,
    });
    expect(screen.getByTestId(`history-${declined}`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`history-${work}`)).toBeNull();
    await u.press(screen.getByTestId('history-filter-result-all'));
    // credential type (shown: two types occur)
    await u.press(screen.getByTestId('history-filter-credential-KYCCredential'));
    expect(screen.getByTestId(`history-${bank}`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`history-${work}`)).toBeNull();
    // nothing matches: say so, Clear resets everything
    await u.press(screen.getByTestId('history-filter-result-declined'));
    expect(screen.getByTestId('history-no-match')).toBeOnTheScreen();
    await u.press(screen.getByText(en.history.filters.clear));
    expect(screen.getByTestId(`history-${work}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`history-${bank}`)).toBeOnTheScreen();
    expect(screen.getByTestId('history-filter-result-all').props.accessibilityState).toEqual({
      checked: true,
    });
  });

  it('one credential type only: no type filter', async () => {
    const [id] = await recordedEntries(newEntry(), DECLINED);
    await open(ROUTES.history);
    await screen.findByTestId(`history-${id}`, {}, SLOW);
    expect(screen.queryByTestId('history-filter-credential')).toBeNull();
  });

  it('status changes are listed below (hidden while filtering); samples only in development builds', async () => {
    vault.openVault();
    const credential = await vault.put(await newRecord());
    const [target] = await vault.statusTargets();
    await vault.applyStatuses([
      { ...target!, id: credential, value: 'revoked', checkedAt: new Date().toISOString() },
    ]);
    vault.closeVault();
    const [id] = await recordedEntries(newEntry());
    jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(true);
    await open(ROUTES.history);
    await screen.findByTestId(`history-${id}`, {}, SLOW);
    expect(screen.getByTestId('history-changes')).toBeOnTheScreen();
    expect(screen.getByText(en.history.statusChangesTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('history-sample-history-1')).toBeOnTheScreen();
    await user().type(screen.getByTestId('history-search'), 'zyx');
    expect(screen.queryByTestId('history-changes')).toBeNull();
    expect(screen.queryByTestId('history-sample-history-1')).toBeNull();
  });

  it('cannot be opened: an error with a retry that reads both again', async () => {
    const [id] = await recordedEntries(newEntry());
    jest.spyOn(vault, 'activity').mockRejectedValueOnce(new vault.VaultStoreError());
    await open(ROUTES.history);
    await screen.findByTestId('history-failed', {}, SLOW);
    await user().press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId(`history-${id}`, {}, SLOW)).toBeOnTheScreen();
  });
});

describe('an entry', () => {
  it('accepted: the verifier as it was (snapshot), purpose, credential and issuer, time (+05:30), shared and withheld NAMES', async () => {
    const at = '2026-12-10T05:00:00.000Z';
    await openEntry(newEntry({ createdAt: at }));
    expect(screen.getByTestId('history-entry-title')).toHaveTextContent('Zyx Verifier');
    expect(
      within(screen.getByTestId('history-entry-badge')).getByText(en.history.badges.accepted),
    ).toBeOnTheScreen();
    const verifier = within(screen.getByTestId('history-entry-verifier'));
    expect(verifier.getByText(en.history.detail.snapshotHint)).toBeOnTheScreen();
    expect(verifier.getByText(VERIFIER.legalName)).toBeOnTheScreen();
    expect(verifier.getByText(VERIFIER.domain)).toBeOnTheScreen();
    expect(verifier.getByText(en.history.detail.verified.verified)).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('history-entry-purpose')).getByText(
        en.purposes['employment-verification'].v1,
      ),
    ).toBeOnTheScreen();
    const credential = within(screen.getByTestId('history-entry-credential-0'));
    expect(credential.getByText(en.credentialTypes.EmploymentCredential)).toBeOnTheScreen();
    expect(credential.getByText(`${en.history.detail.issuer}: Zyx Works`)).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('history-entry-time')).getByText(
        `${formatDateTime(at, 'en')} (+05:30)`,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('history-shared-full_name')).toHaveTextContent('Full name');
    expect(screen.getByTestId('history-shared-employee_id')).toBeOnTheScreen();
    expect(screen.getByTestId('history-withheld-designation')).toBeOnTheScreen();
    expect(screen.queryByTestId('history-shared-designation')).toBeNull();
    expect(screen.getByTestId('history-entry-explain')).toHaveTextContent(
      en.history.detail.explain.accepted,
    );
    expect(screen.getByText(en.history.detail.namesOnly)).toBeOnTheScreen();
    expect(screen.queryByTestId('history-entry-reason')).toBeNull();
    expect(screen.queryByTestId('history-entry-reference')).toBeNull();
  });

  it.each([
    ['not_accepted', en.history.detail.explain.not_accepted],
    ['delivered_unknown', en.history.detail.explain.delivered],
    [null, en.history.detail.explain.unconfirmed],
  ] as const)('shared, outcome %s: its plain explanation', async (outcome, words) => {
    await openEntry(newEntry({ outcome, withheldOptionalClaimNames: [] }));
    expect(screen.getByTestId('history-entry-explain')).toHaveTextContent(words);
    expect(screen.getByText(en.history.detail.withheldNone)).toBeOnTheScreen();
  });

  it('declined by you: nothing shared, no lists of names', async () => {
    await openEntry(DECLINED);
    expect(screen.getByTestId('history-entry-explain')).toHaveTextContent(
      en.history.detail.explain.declined,
    );
    expect(screen.queryByTestId('history-entry-shared')).toBeNull();
    expect(screen.queryByTestId('history-entry-withheld')).toBeNull();
  });

  it.each(NOT_SENT_REASONS.map((reason) => [reason]))(
    'not sent (%s): the reason in words',
    async (reason: NotSentReason) => {
      await openEntry(notSent(reason));
      expect(screen.getByTestId('history-entry-explain')).toHaveTextContent(
        en.history.detail.explain.not_sent,
      );
      expect(
        within(screen.getByTestId('history-entry-reason')).getByText(
          en.history.detail.reasons[reason],
        ),
      ).toBeOnTheScreen();
    },
  );

  it('the session reference when known ("quote this"), and "Purpose not provided" for a template without words', async () => {
    await openEntry(
      newEntry({ sessionReference: '1c26a0f3', template: { id: 'unknown-template', version: 1 } }),
    );
    const reference = within(screen.getByTestId('history-entry-reference'));
    expect(reference.getByText('1C26A0F3')).toBeOnTheScreen();
    expect(reference.getByText(en.history.detail.referenceHint)).toBeOnTheScreen();
    expect(screen.getByText(en.history.detail.purposeUnknown)).toBeOnTheScreen();
  });

  it('missing snapshot parts and an issuer not known: "Not recorded"; no shared names: "Nothing was shared"', async () => {
    await openEntry(
      newEntry({
        verifier: { ...VERIFIER, legalName: null, domain: null, verifiedStatus: 'unknown' },
        credentials: [{ type: 'KYCCredential', issuerName: null, vaultId: null }],
        sharedClaimNames: [],
        template: null,
      }),
    );
    const verifier = within(screen.getByTestId('history-entry-verifier'));
    expect(verifier.getAllByText(en.history.detail.notRecorded)).toHaveLength(3);
    expect(
      screen.getByText(`${en.history.detail.issuer}: ${en.history.detail.notRecorded}`),
    ).toBeOnTheScreen();
    expect(screen.getByText(en.history.detail.sharedNone)).toBeOnTheScreen();
    expect(screen.getByText(en.history.detail.purposeUnknown)).toBeOnTheScreen();
  });

  it('the snapshot stays: a later entry with the verifier’s new name changes nothing of the earlier one', async () => {
    const [before, after] = await recordedEntries(
      newEntry({ createdAt: ago(2 * DAY) }),
      newEntry({
        verifier: { ...VERIFIER, displayName: 'Zyx Renamed', verifiedStatus: 'unverified' },
      }),
    );
    await open(ROUTES.historyEntry(before!));
    await screen.findByTestId('history-entry-verifier', {}, SLOW);
    expect(screen.getByTestId('history-entry-title')).toHaveTextContent('Zyx Verifier');
    expect(screen.getByText(en.history.detail.verified.verified)).toBeOnTheScreen();
    expect(screen.queryByText('Zyx Renamed')).toBeNull();
    await act(async () => void (await i18n.changeLanguage('en')));
    expect(after).not.toBe(before);
  });

  it('View this credential: its CURRENT contents while it is in the vault; hidden once deleted', async () => {
    vault.openVault();
    const credential = await vault.put(await newRecord());
    vault.closeVault();
    const id = await openEntry(
      newEntry({
        credentials: [
          { type: 'EmploymentCredential', issuerName: 'Zyx Works', vaultId: credential },
        ],
      }),
    );
    const view = await screen.findByTestId(`history-entry-view-${credential}`, {}, SLOW);
    expect(view.props.accessibilityHint).toBe(en.history.detail.viewCredentialHint);
    expect(screen.getByText(en.history.detail.viewCredentialHint)).toBeOnTheScreen();
    await user().press(view);
    expect(screen).toHavePathname(ROUTES.credential(credential));
    await act(async () => vault.remove(credential));
    await act(async () => void (await screen.unmount()));
    await open(ROUTES.historyEntry(id));
    await screen.findByTestId('history-entry-result', {}, SLOW);
    expect(screen.queryByTestId(`history-entry-view-${credential}`)).toBeNull();
  });

  it('Delete entry: the app’s own dialog; Cancel keeps it, Delete removes it and goes back to the list', async () => {
    const id = await openEntry(newEntry());
    const u = user();
    await u.press(screen.getByTestId('history-entry-delete'));
    expect(screen.getByText(en.history.detail.deleteTitle)).toBeOnTheScreen();
    await u.press(screen.getByTestId('history-entry-delete-dialog-cancel'));
    expect(await storedEntries()).toHaveLength(1);
    await u.press(screen.getByTestId('history-entry-delete'));
    await u.press(screen.getByTestId('history-entry-delete-dialog-confirm'));
    expect(await screen.findByText(en.history.detail.deleted, {}, SLOW)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.history);
    expect((await storedEntries()).map((e) => e.id)).not.toContain(id);
  });

  it('Delete fails: said so, the entry stays', async () => {
    await openEntry(newEntry());
    jest.spyOn(vault, 'deleteActivity').mockRejectedValueOnce(new vault.VaultStoreError());
    const u = user();
    await u.press(screen.getByTestId('history-entry-delete'));
    await u.press(screen.getByTestId('history-entry-delete-dialog-confirm'));
    expect(await screen.findByText(en.history.detail.deleteFailed, {}, SLOW)).toBeOnTheScreen();
    expect(await storedEntries()).toHaveLength(1);
  });

  it('an entry migrated from version 1: what it never recorded says "Not recorded"', async () => {
    vault.openVault();
    await vault.recordActivity(newEntry()); // creates the index
    vault.closeVault();
    const migrated = {
      ...newEntry(),
      v: 2,
      id: 'a'.repeat(32),
      createdAt: '2026-12-03T05:00:00.000Z',
      kind: 'not_sent',
      outcome: null,
      notSentReason: null,
      verifier: { ...VERIFIER, legalName: null, domain: null, verifiedStatus: 'unknown' },
      template: null,
      credentials: [{ type: 'EmploymentCredential', issuerName: null, vaultId: null }],
      sharedClaimNames: [],
      withheldOptionalClaimNames: [],
      migratedFrom: 1,
    };
    jest.spyOn(vault, 'activity').mockResolvedValue([
      migrated as never,
      {
        ...migrated,
        id: 'c'.repeat(32),
        kind: 'shared',
        outcome: 'delivered_unknown',
        sharedClaimNames: ['full_name'],
      } as never,
    ]);
    await open(ROUTES.historyEntry('a'.repeat(32)));
    await screen.findByTestId('history-entry-result', {}, SLOW);
    expect(
      within(screen.getByTestId('history-entry-reason')).getByText(en.history.detail.notRecorded),
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('history-entry-purpose')).getByText(en.history.detail.notRecorded),
    ).toBeOnTheScreen();
    await act(async () => void (await screen.unmount()));
    await open(ROUTES.historyEntry('c'.repeat(32)));
    await screen.findByTestId('history-entry-withheld', {}, SLOW);
    expect(
      within(screen.getByTestId('history-entry-withheld')).getByText(en.history.detail.notRecorded),
    ).toBeOnTheScreen();
  });

  it('in Sinhala: the Sinhala name, the badge and the labels', async () => {
    const id = await openEntry(newEntry());
    await act(async () => void (await i18n.changeLanguage('si')));
    expect(screen.getByTestId('history-entry-title')).toHaveTextContent(VERIFIER.displayNameSi);
    expect(
      within(screen.getByTestId('history-entry-badge')).getByText(si.history.badges.accepted),
    ).toBeOnTheScreen();
    expect(screen.getByText(si.history.detail.sharedTitle)).toBeOnTheScreen();
    expect(screen.getByText(si.history.detail.verified.verified)).toBeOnTheScreen();
    await act(async () => void (await screen.unmount()));
    await open(ROUTES.history); // the app starts in the saved language (English) …
    await screen.findByTestId(`history-${id}`, {}, SLOW);
    await act(async () => void (await i18n.changeLanguage('si'))); // … then Sinhala
    expect(row(id).getByText(VERIFIER.displayNameSi)).toBeOnTheScreen();
    expect(row(id).getByText(si.history.badges.accepted)).toBeOnTheScreen();
    expect(screen.getByText(si.history.today)).toBeOnTheScreen();
  });
});

describe('Settings → History', () => {
  it('reached from Settings; retention 12 months by default, keep forever off', async () => {
    await open(ROUTES.settings);
    await user().press(await screen.findByTestId('settings-history', {}, SLOW));
    expect(screen).toHavePathname(ROUTES.historySettings);
    const twelve = await screen.findByTestId('history-retention-12m', {}, SLOW);
    expect(twelve.props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('history-retention-forever').props.accessibilityState).toEqual({
      checked: false,
    });
    expect(screen.getByText(en.historySettings.hint)).toBeOnTheScreen();
  });

  it('a shorter period deletes what is now too old at once; choosing the same one does nothing', async () => {
    await recordedEntries(newEntry({ createdAt: ago(120 * DAY) }), newEntry());
    await open(ROUTES.historySettings);
    const u = user();
    await u.press(await screen.findByTestId('history-retention-12m', {}, SLOW));
    expect(await storedEntries()).toHaveLength(2);
    await u.press(screen.getByTestId('history-retention-3m'));
    expect(await screen.findByText(en.historySettings.saved, {}, SLOW)).toBeOnTheScreen();
    await waitFor(() =>
      expect(screen.getByTestId('history-retention-3m').props.accessibilityState).toEqual({
        checked: true,
      }),
    );
    expect(await storedEntries()).toHaveLength(1);
    expect(await vault.historyRetention()).toBe('3m');
  });

  it('the setting cannot be saved: said so', async () => {
    await open(ROUTES.historySettings);
    jest.spyOn(vault, 'setHistoryRetention').mockRejectedValueOnce(new vault.VaultStoreError());
    await user().press(await screen.findByTestId('history-retention-6m', {}, SLOW));
    expect(await screen.findByText(en.historySettings.notSaved, {}, SLOW)).toBeOnTheScreen();
  });

  it('Clear all: the app’s own dialog (never window.confirm); Cancel keeps, Clear all deletes every entry', async () => {
    await recordedEntries(newEntry(), DECLINED);
    const confirm = jest.fn();
    (globalThis as { confirm?: unknown }).confirm = confirm;
    await open(ROUTES.historySettings);
    const u = user();
    await u.press(await screen.findByTestId('history-clear-all', {}, SLOW));
    expect(screen.getByText(en.historySettings.clearTitle)).toBeOnTheScreen();
    expect(screen.getByText(en.historySettings.clearMessage)).toBeOnTheScreen();
    await u.press(screen.getByTestId('history-clear-dialog-cancel'));
    expect(await storedEntries()).toHaveLength(2);
    await u.press(screen.getByTestId('history-clear-all'));
    await u.press(screen.getByTestId('history-clear-dialog-confirm'));
    expect(await screen.findByText(en.historySettings.cleared, {}, SLOW)).toBeOnTheScreen();
    expect(await storedEntries()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    delete (globalThis as { confirm?: unknown }).confirm;
  });

  it('Clear all fails: said so', async () => {
    await open(ROUTES.historySettings);
    jest.spyOn(vault, 'clearHistory').mockRejectedValueOnce(new vault.VaultStoreError());
    const u = user();
    await u.press(await screen.findByTestId('history-clear-all', {}, SLOW));
    await u.press(screen.getByTestId('history-clear-dialog-confirm'));
    expect(await screen.findByText(en.historySettings.clearFailed, {}, SLOW)).toBeOnTheScreen();
  });

  it('cannot be opened: an error with a retry', async () => {
    jest.spyOn(vault, 'historyRetention').mockRejectedValueOnce(new vault.VaultStoreError());
    await open(ROUTES.historySettings);
    await screen.findByTestId('history-settings-failed', {}, SLOW);
    await user().press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId('history-retention-12m', {}, SLOW)).toBeOnTheScreen();
  });

  it('in Sinhala', async () => {
    await open(ROUTES.historySettings);
    await screen.findByTestId('history-retention-12m', {}, SLOW);
    await act(async () => void (await i18n.changeLanguage('si')));
    expect(screen.getByText(si.historySettings.options['12m'])).toBeOnTheScreen();
    expect(screen.getByText(si.historySettings.clearAll)).toBeOnTheScreen();
  });
});

describe('offline', () => {
  it('list, entry and settings make no request at all (this file runs with the network blocked)', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const [id] = await recordedEntries(newEntry(), DECLINED);
    await open(ROUTES.history);
    await user().press(await screen.findByTestId(`history-${id}`, {}, SLOW));
    await screen.findByTestId('history-entry-result', {}, SLOW);
    await act(async () => void (await screen.unmount()));
    await open(ROUTES.historySettings);
    await screen.findByTestId('history-retention-12m', {}, SLOW);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
