**Table AI-8. Stress set (out-of-distribution, synthetic) at the same threshold 0.6421: PR-AUC 0.3342, ROC-AUC 0.8224**

| Slice | Value | Events | FPR (iforest-v1) | DR (iforest-v1) | Episodes detected | DR (baseline-0) |
|---|---|---|---|---|---|---|
| All |  | 35687 | 0.0051 [0.0044, 0.0059] | 0.1071 [0.0947, 0.1209] | 23/48 | 0.1000 [0.0880, 0.1135] |
| Intensity | 0.35 | 332 |  | 0.0542 [0.0346, 0.0841] | 3/12 | 0.0060 [0.0017, 0.0217] |
| Intensity | 0.5 | 390 |  | 0.0282 [0.0158, 0.0498] | 3/12 | 0.0077 [0.0026, 0.0224] |
| Intensity | 0.75 | 622 |  | 0.1350 [0.1104, 0.1642] | 8/12 | 0.2331 [0.2016, 0.2679] |
| Intensity | 1.0 | 795 |  | 0.1459 [0.1231, 0.1722] | 9/12 | 0.0805 [0.0635, 0.1015] |
| Scenario | burst sessions | 601 |  | 0.0067 [0.0026, 0.0170] | 2/8 | 0.0715 [0.0535, 0.0950] |
| Scenario | multi-verifier | 183 |  | 0.0000 [0.0000, 0.0206] | 0/8 | 0.0000 [0.0000, 0.0206] |
| Scenario | fetch-limit abuse | 66 |  | 0.3485 [0.2448, 0.4689] | 2/4 | 0.3182 [0.2185, 0.4379] |
| Scenario | odd-hour activity | 315 |  | 0.0317 [0.0173, 0.0574] | 4/8 | 0.0000 [0.0000, 0.0120] |
| Scenario | repeated failures | 387 |  | 0.1395 [0.1085, 0.1776] | 5/8 | 0.1783 [0.1434, 0.2195] |
| Scenario | stale-status spike | 186 |  | 0.3226 [0.2596, 0.3928] | 4/4 | 0.2742 [0.2151, 0.3424] |
| Scenario | unrecognised device | 401 |  | 0.1945 [0.1587, 0.2361] | 6/8 | 0.0748 [0.0529, 0.1048] |
| Day type (normal events) | month-end | 6765 | 0.0037 [0.0025, 0.0054] |  |  |  |
| Day type (normal events) | other days | 26783 | 0.0055 [0.0046, 0.0064] |  |  |  |
| Org profile (normal events) | bank | 13859 | 0.0022 [0.0015, 0.0031] |  |  |  |
| Org profile (normal events) | recruiter | 1609 | 0.0112 [0.0071, 0.0176] |  |  |  |
| Org profile (normal events) | retailer | 8490 | 0.0082 [0.0065, 0.0104] |  |  |  |
| Org profile (normal events) | telco | 9590 | 0.0055 [0.0042, 0.0072] |  |  |  |

Never used for training, selection or the threshold. Wilson 95 % CIs.
