# Evidence guide: the credential list (S2, 30 Nov 2026)

The Credentials tab grouped by organisation ([mobile-wallet.md](../../frontend/mobile-wallet.md) section 25). Save each
screenshot in this folder under the file name given. **Use the mixed samples or synthetic holders only.**

## Before you start

1. `cd wallet; npm start` (PowerShell, **on mains power**); scan Metro's QR code with Expo Go. No backend is needed.
2. For step 3 the vault must be empty: use a fresh installation, or Settings → Diagnostics → Reset onboarding (this
   **deletes every credential and key** on the phone's wallet).

## Steps

| #   | Step               | What to do and capture                                                                                                                               | File name                     |
| --- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 1   | Tests              | `cd wallet; npm run test:coverage`: "Tests: 1457 passed", 37 suites, the "All files" row                                                             | `s2-list-tests.png`           |
| 2   | List test cases    | `npx jest test/credential-sections test/credential-list --verbose`                                                                                   | `s2-list-test-cases.png`      |
| 3   | Empty wallet       | Credentials tab: the drawing, "Your wallet is empty", "Scan a QR code"                                                                               | `s2-list-empty.png`           |
| 4   | Scan button        | Press "Scan a QR code": the Scan tab                                                                                                                 | `s2-list-empty-to-scan.png`   |
| 5   | Add mixed samples  | Settings → Diagnostics → Vault → Add mixed samples: 6 credentials, 1 unreadable                                                                      | `s2-list-add-samples.png`     |
| 6   | Top of the list    | Credentials: "5 credentials from 2 organisations", "Needs attention" first                                                                           | `s2-list-needs-attention.png` |
| 7   | Employer           | The employer's heading (name, web address, count); Valid "Checked 5 minutes ago"; the dimmed "Replaced by a newer version" card last                 | `s2-list-employer.png`        |
| 8   | Bank               | Not checked yet, Expired ("Expired on …", although last checked as valid), Revoked, in this order                                                    | `s2-list-bank.png`            |
| 9   | Offline expiry     | Flight mode, close and open the app: the expired card is still Expired                                                                               | `s2-list-offline.png`         |
| 10  | Pull to refresh    | Pull the list down: the spinner, then the same list. The wallet only reads its vault again (status checks come later)                                | `s2-list-refresh.png`         |
| 11  | Detail             | Press a card: its detail with the same status                                                                                                        | `s2-list-detail.png`          |
| 12  | Remove             | "Needs attention" → Remove → confirm: the section is gone, the others stay                                                                           | `s2-list-removed.png`         |
| 13  | Dark               | Settings → Appearance → Dark: list and dimmed card                                                                                                   | `s2-list-dark.png`            |
| 14  | Largest font       | Phone settings → largest font (and display size): cards and headings grow, nothing is cut off                                                        | `s2-list-large-font.png`      |
| 15  | Sinhala            | Language Sinhala: summary, headings, cards                                                                                                           | `s2-list-sinhala.png`         |
| 16  | Screen reader      | TalkBack on a card: type, organisation, holder, status, expiry, last check (screen recording)                                                        | `s2-list-talkback.png`        |
| 17  | Upgrade            | Only if this phone has credentials received before 30 Nov: after the update they are all listed with the status they had                             | `s2-list-upgrade.png`         |
| 18  | Real organisations | With the backend ([s2-wallet-receive-guide.md](s2-wallet-receive-guide.md)): one credential from the employer and one from the bank, in two sections | `s2-list-real.png`            |

## After the screenshots

Record the file names and the phone model in the "credential list" entry of [sprint-2.md](../sprint-2.md), and whether the
organisation names sort correctly in Sinhala (it depends on the phone's language data).
