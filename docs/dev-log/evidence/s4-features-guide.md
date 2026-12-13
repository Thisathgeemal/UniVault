# Evidence guide: feature set v1, contract 1.2 and dataset v2 (S4, 12 Dec 2026)

This guide lists the screenshots for feature set v1, contract 1.2 and dataset v2, and how to take each one. Background: Decisions 075
and 076, [features-v1.md](../../ai/features-v1.md), [contract 1.2](../../api/ai-service/README.md) and
[dataset-v1.md §10](../../ai/dataset-v1.md).

Save each screenshot in this folder under the file name given. Run everything in **PowerShell** on the development PC, from
`ai-service/`, with the venv installed (`python -m pip install -r requirements-dev.txt`). In the commands, `python` means
`.\.venv\Scripts\python.exe`, or plain `python` after `.\.venv\Scripts\Activate.ps1`.

## Before you start

1. **Stop the backend** (`npm run dev`) before step 2. PGlite is single-process, and the export opens the database.
2. Keep secrets and raw data out of every screenshot: never show `.env`, a key file, the key store folder or the rows of a raw export.
   `X_*.csv` holds features only and `y_*.csv` holds labels only; both are fine to show.
3. Build the data once, in this order:
   - `cd ..\backend; npm run analytics:export -- --from 2026-11-01 --to 2026-12-31 --out analytics-out/dataset-input/events.csv; cd ..\ai-service`
   - `python -m pipeline.run --config pipeline/config/dataset-v2.yaml --real ..\backend\analytics-out\dataset-input\events.csv`

## Screenshots

| #   | File name                       | What to do                                                                                                                                                                                                                                                                                                                                                 |
| --- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-fe-registry.png`            | Open `ai-service/features/registry.py` in the editor and show `FEATURES` from the first two entries (name, description, sources, formula, missing, transform, scenarios), then `FEATURE_NAMES`. Or run `python -c "from features.registry import REGISTRY; [print(f'{i+1:2} {s.name:46} {s.formula}') for i, s in enumerate(REGISTRY)]"` (all 24 in order) |
| 2   | `s4-fe-build-run.png`           | `python -m features.build --dataset data/dataset-v2 --out data/features-v1`: the summary (24 features, the three shapes, CSV bytes committed, the four SHA-256 lines). Run it a second time and show the same four hashes                                                                                                                                  |
| 3   | `s4-fe-matrix-preview.png`      | `Import-Csv data\features-v1\X_validation.csv \| Select-Object -First 5 \| Format-Table log_org_sessions_1h, hour_sin, hour_cos, failure_ratio_1h, log_seconds_since_last, is_first_session, cred_kyc`, then `Get-Content data\features-v1\y_validation.csv -TotalCount 6`                                                                                 |
| 4   | `s4-fe-feature-names.png`       | `Get-Content data\features-v1\feature_names.json` (24 names, the `_missing` flags last)                                                                                                                                                                                                                                                                    |
| 5   | `s4-fe-params-json.png`         | `Get-Content data\features-v1\transformer-params.json`: kind, `feature_set_version` 1, `contract_version` 1.2, `fitted_on` (dataset-v2, train, 16 697 rows, the train.csv hash), settings, medians, caps, categories. A plain JSON file, no pickle                                                                                                         |
| 6   | `s4-fe-report-summary.png`      | Open `data/features-v1/feature-report.md` in the Markdown preview, sections "Matrices" and "Summary statistics (train)", including the line listing the constant and near-constant features                                                                                                                                                                |
| 7   | `s4-fe-correlation.png`         | The same file, section "Correlation (train)": the heatmap (`charts/correlation.png`) and "Pairs with \|r\| > 0.9: none"                                                                                                                                                                                                                                    |
| 8   | `s4-fe-scenario-separation.png` | The same file, section "Which features separate each scenario (validation)": the table and the heatmap (`charts/scenario-separation.png`). Point out `credential_multi_verifier` (no strong feature: features-v1.md §8)                                                                                                                                    |
| 9   | `s4-fe-train-serve-test.png`    | `python -m pytest tests/test_features_serving.py -v --no-cov`: every test passed, including `test_every_validation_row_and_its_1_2_request_give_identical_vectors` and `test_score_hands_the_scorer_the_same_vector_as_the_matrix`                                                                                                                         |
| 10  | `s4-fe-contract-v12.png`        | `cd ..\backend; npx vitest run test/ai-service-contract.test.ts` (1.2 fields required in 1.2, refused in 1.0 and 1.1; every example as named). Then `cd ..\ai-service; python -m pytest tests/test_score_api.py -k "v12 or 1_2" -v --no-cov`                                                                                                               |
| 11  | `s4-fe-tests.png`               | `.\.venv\Scripts\ruff.exe check .; .\.venv\Scripts\mypy.exe; python -m pytest` (all passed; the coverage table includes `features\*.py`, TOTAL ≥ 90 %), and `cd ..\backend; npx vitest run test/org-context-counts.test.ts` (seconds, first session null, distinct counts, no hash in events or exports)                                                   |

## Notes for the captions

- **Determinism:** the dataset's `manifest.json` differs between runs only in `generated_at`. Every file hash is equal, and
  features-v1 is byte-identical.
- **Privacy:** the distinct-credential count is computed in the backend from keyed daily hashes. Only the number leaves the table
  ([credential-activity.md §2.1](../../security/credential-activity.md)).
