# Reviewing the Sinhala text of the wallet and the portals: guide for the native-speaker reviewer

Thank you for reviewing the Sinhala text of the UniVault wallet, a phone app in which a person keeps digital cards (credentials)
from their employer or bank and shares selected details with organisations that check them. The Sinhala text was written by a
non-native speaker and needs your eye before the app is used by real people.

You need about 3–5 hours for the whole wallet sheet (944 short texts); you can return it in parts. The issuer portal (the website
employers and banks use to issue credentials) has two more sheets of the same kind: `portal-core-strings` (texts both portals share)
and `issuer-portal-strings` (Decision 094); the same columns and rules apply.

## What you receive

- `wallet-strings.xlsx` (Excel / LibreOffice / Google Sheets) or `wallet-strings.csv` (the same content). One row per text.
- [glossary.md](glossary.md): the fixed Sinhala words for the app's terms (credential, wallet, issuer, …).
- Optionally, screenshots of the app in Sinhala (the evidence guide `docs/dev-log/evidence/s4-i18n-guide.md` lists them).

## The columns

| Column             | Meaning                                                                                                 | Change it? |
| ------------------ | ------------------------------------------------------------------------------------------------------- | ---------- |
| `key`              | The text's name in the code                                                                             | **No**     |
| `english`          | The English text (the meaning to keep)                                                                  | **No**     |
| `sinhala`          | The current Sinhala text                                                                                | Yes        |
| `screen`           | Where the text appears in the app                                                                       | No         |
| `max_length`       | For buttons, tabs and titles: about how many characters fit. Longer text may be cut off on small phones | No         |
| `status`           | `pending` (not reviewed yet), `approved` (correct as it is) or `changed` (you wrote a better text)      | Yes        |
| `reviewer_comment` | Anything you want to tell us (a question, a doubt, a glossary change)                                   | Yes        |

## For each row

1. Read the English and the Sinhala. Ask: is the meaning the same? Is it natural, everyday Sinhala that a person with little
   experience of apps understands? Is the spelling correct (including ZWJ conjuncts such as ්‍ය, ්‍ර)?
2. If it is right, set `status` to **approved**.
3. If not, write the better text in `sinhala` and set `status` to **changed**.
4. If you are unsure, leave it `pending` and write your question in `reviewer_comment`.

## Rules that protect the app

- **Keep every placeholder exactly as it is.** Text in double curly brackets, such as `{{date}}`, `{{issuer}}`, `{{count}}`, is
  replaced by the app with a date, a name or a number. Move it to where it belongs in the Sinhala sentence, but never translate,
  change or remove it. A row that breaks a placeholder is refused when we import the sheet, and we will ask you about it.
- **Plurals.** Keys ending in `_one` and `_other` are the same text for one item and for several (`{{count}}`). In Sinhala, `_one`
  is used for 0 and 1. Both rows need text.
- **Keep the glossary terms** (glossary.md) unless you think a term is wrong: then say so in the comment of one row and we change
  it everywhere.
- **Buttons and tabs are short.** Respect `max_length` where it is given; prefer a short common word to an exact long one.
- **Do not change** `key`, `english`, the column names or the order of columns, and do not add or delete rows.
- **Words kept in Latin letters:** UniVault, PIN, QR, Face ID, Touch ID, Android, iOS, version numbers.
- **Status words** (valid, expired, revoked, replaced) are also used by the issuer's website: if you change one, please mention it in
  the comment so we change both.
- Dates and times are built by the app; you will not see them in the sheet.

## Returning the sheet

Save it as **CSV UTF-8** (Excel: File → Save As → "CSV UTF-8 (Comma delimited)") or send the .xlsx back and we export it. We then
run `npm run i18n:import-review -- --csv <your file> --dry-run`, which lists every refused row with its line number; we contact you
about those and import the rest. Rows you approved or changed lose their "needs native-speaker review" mark in the code.

## For the developer

- Export: `npm run i18n:export-review` (writes `docs/i18n/review/wallet-strings.csv` and `.xlsx`, and the portals' sheets
  `portal-core-strings` and `issuer-portal-strings`, Decision 094; deterministic). `-- --app <wallet|portal-core|issuer-portal>` writes one.
- Import: `npm run i18n:import-review -- [--app <name>] --csv <file> [--target <si.ts>] [--dry-run]` (`--app` defaults to wallet and picks
  the default CSV, target and exports); refuses unknown keys or statuses, rows whose
  English changed since the export, empty Sinhala, broken placeholders and "changed" rows with unchanged text; formats with Prettier
  and imports the result again before writing; exit code 1 if any row was refused.
- Convert a returned .xlsx to CSV UTF-8 first (Excel or LibreOffice), keeping the header row.
- Portals (Decision 094, [portal-i18n.md](portal-i18n.md) §4): the issuer portal and portal-core have their own sheets (same columns,
  same rules; the screen column names the page) and import with `--app issuer-portal` / `--app portal-core`. The texts new on 16 Dec are
  listed in [review/portal-i18n-si.md](review/portal-i18n-si.md); the Recovery cases texts in
  [review/issuer-portal-recovery-si.md](review/issuer-portal-recovery-si.md) (Decision 093; the issuer sheet now carries them too).
- After importing: `cd wallet; npm run lint; npx jest test/i18n` and re-export the sheet. Details: [mobile-wallet.md](../frontend/mobile-wallet.md) §34.6.
