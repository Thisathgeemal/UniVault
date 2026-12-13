**Table AI-4. iforest-v1 vs baseline-0 on the same test events (McNemar on paired correctness at the validation-tuned thresholds)**

| Measure | iforest-v1 | baseline-0 (FPR rule) | baseline-0 (fixed 0.7) |
|---|---|---|---|
| Threshold | 0.6421 | 0.9976 | 0.7000 |
| FPR | 0.0098 [0.0075, 0.0128] | 0.0094 [0.0072, 0.0124] | 0.0434 [0.0383, 0.0492] |
| Detection rate | 0.1379 [0.1236, 0.1536] | 0.1636 [0.1481, 0.1804] | 0.6678 [0.6470, 0.6880] |
| Precision | 0.8404 | 0.8665 | 0.8518 |
| PR-AUC | 0.7202 | 0.7640 | 0.7640 |
| ROC-AUC | 0.8671 | 0.8859 | 0.8859 |
| Episodes detected | 20/31 | 14/31 |  |
| Delta PR-AUC (iforest - baseline) | -0.0438 [-0.0836, -0.0118] |  |  |
| McNemar: both correct / only iforest / only baseline / both wrong | 5487 / 150 / 204 / 1593 |  |  |
| McNemar exact p (two-sided) | 0.004779 |  |  |

baseline-0's rules were written from the generator's own parameters, so on synthetic data it is optimistic by construction. McNemar compares the two at their FPR-rule thresholds; the fixed 0.7 column (FPR above the budget) is for reference only. Delta PR-AUC CI: paired episode-aware bootstrap.
