# Evidence guide: anomaly dataset v1 and contract 1.1 (S4, 9 Dec 2026)

What to do for each screenshot (Decisions 071–074; [dataset-v1.md](../../ai/dataset-v1.md), [contract 1.1](../../api/ai-service/README.md),
[credential-activity.md](../../security/credential-activity.md)). Save each one in this folder under the file name given. Run everything
in **PowerShell** on the development PC, with the ai-service venv installed (`python -m pip install -r requirements-dev.txt`).

## Before you start

1. **Stop the backend** (`npm run dev`): PGlite is single-process and the export opens the database.
2. Never show `.env`, a key file, the key store folder or a raw export's rows in a screenshot. The export holds pseudonyms only, but
   keep it out of the pictures anyway: show its line count and the folder being ignored instead.

## Screenshots

| #   | File name                     | What to do                                                                                                                                                                                                                                                                     |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s4-ds-real-export.png`       | `cd backend; npm run analytics:export -- --from 2026-11-01 --to 2026-12-31 --out analytics-out/dataset-input/events.csv` (the summary line: rows, pseudonymised), then `git check-ignore -v analytics-out/dataset-input/events.csv` (the `**/analytics-out/` rule)             |
| 2   | `s4-ds-pipeline-run.png`      | `cd ..\ai-service; .\.venv\Scripts\Activate.ps1; python -m pipeline.run --config pipeline/config/dataset-v1.yaml --real ..\backend\analytics-out\dataset-input\events.csv` (the summary: rows by source, splits, scenarios, CSV committed or ignored, the dataset.csv SHA-256) |
| 3   | `s4-ds-manifest.png`          | `Get-Content data\dataset-v1\manifest.json` (version, contract 1.1, seed, config hash, source commit, counts, the SHA-256 of every file). Run step 2 again and show both `dataset.csv` hashes equal (`(Get-Content data\dataset-v1\manifest.json \| ConvertFrom-Json).files`)  |
| 4   | `s4-ds-scenario-counts.png`   | `data/dataset-v1/validation-report.md` in the Markdown preview, section "Rows by scenario and split" (every scenario with its episodes and rows; train 0 anomalies)                                                                                                            |
| 5   | `s4-ds-validation-report.png` | The same file, section "Checks" (Result PASSED; contract 0 invalid rows; 0 duplicates; point in time 0 of 400; PII 0)                                                                                                                                                          |
| 6   | `s4-ds-real-vs-synthetic.png` | The same file, section "Real vs synthetic" (means, medians, KS D and p; "n/a" where the real sample is too small)                                                                                                                                                              |
| 7   | `s4-ds-pii-scan.png`          | `pytest tests/test_pipeline_combine.py -v --no-cov` (one planted value per deny-list pattern caught, reported by pattern and line only)                                                                                                                                        |
| 8   | `s4-ds-datasheet.png`         | `data/dataset-v1/datasheet.md` in the Markdown preview (Motivation, Composition, Collection process, …)                                                                                                                                                                        |
| 9   | `s4-ds-split-summary.png`     | `pytest tests/test_pipeline_split.py -v --no-cov` next to the "split / rows / anomalous rows / episodes" table of validation-report.md                                                                                                                                         |
| 10  | `s4-ds-contract-v11.png`      | `cd ..\backend; npx vitest run test/ai-service-contract.test.ts` (1.1 fields required in 1.1, refused in 1.0; every example as named), or [docs/api/ai-service/README.md](../../api/ai-service/README.md) §6 in the preview                                                    |
| 11  | `s4-ds-tests.png`             | `cd ..\ai-service; ruff check .; mypy; pytest` (all passed, coverage table incl. `pipeline\*.py`, TOTAL ≥ 90 %), and `cd ..\backend; npx vitest run test/credential-activity.test.ts`                                                                                          |
