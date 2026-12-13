**Table AI-1. Headline test metrics at the validation-tuned thresholds (iforest-v1 0.6421, baseline-0 0.9976); 95 % CIs in brackets**

| Metric | iforest-v1 | baseline-0 | CI method |
|---|---|---|---|
| FPR (primary) | 0.0098 [0.0075, 0.0128] | 0.0094 [0.0072, 0.0124] | Wilson |
| Detection rate (TPR) | 0.1379 [0.1236, 0.1536] | 0.1636 [0.1481, 0.1804] | Wilson |
| Detection rate, episode bootstrap | 0.1379 [0.0808, 0.2057] |  | bootstrap (episodes) |
| Precision | 0.8404 | 0.8665 |  |
| F1 | 0.2369 [0.1462, 0.3343] | 0.2753 [0.1419, 0.4010] | bootstrap (episodes) |
| Specificity | 0.9902 | 0.9906 |  |
| PR-AUC | 0.7202 [0.6339, 0.7879] | 0.7640 [0.7003, 0.8162] | bootstrap (episodes) |
| ROC-AUC | 0.8671 [0.8235, 0.9044] | 0.8859 [0.8524, 0.9160] | bootstrap (episodes) |
| TP / FP / FN / TN | 279 / 53 / 1744 / 5358 | 331 / 51 / 1692 / 5360 | counts |

Test split: 7434 events (5411 normal, 2023 anomalous in 31 episodes), all synthetic. Bootstrap: 2000 resamples, seed 20261213, normal events resampled singly and anomaly episodes resampled whole.
