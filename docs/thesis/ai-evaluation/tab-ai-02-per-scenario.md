**Table AI-2. Event-level detection rate per anomaly scenario (test; Wilson 95 % CIs)**

| Scenario | Events | iforest-v1 DR | baseline-0 DR | Episodes detected (iforest-v1) |
|---|---|---|---|---|
| burst sessions | 557 | 0.0054 [0.0018, 0.0157] | 0.0000 [0.0000, 0.0068] | 1/5 |
| multi-verifier | 163 | 0.0491 [0.0251, 0.0938] | 0.0368 [0.0170, 0.0780] | 2/5 |
| fetch-limit abuse | 66 | 0.0000 [0.0000, 0.0550] | 0.4545 [0.3402, 0.5738] | 0/3 |
| odd-hour activity | 277 | 0.0975 [0.0679, 0.1381] | 0.0000 [0.0000, 0.0137] | 4/5 |
| repeated failures | 440 | 0.2023 [0.1674, 0.2423] | 0.3545 [0.3113, 0.4003] | 5/5 |
| stale-status spike | 196 | 0.4745 [0.4057, 0.5442] | 0.5510 [0.4811, 0.6190] | 3/3 |
| unrecognised device | 324 | 0.1821 [0.1439, 0.2278] | 0.0957 [0.0682, 0.1326] | 5/5 |

Wilson intervals treat events as independent; events of one episode are correlated, so these intervals are optimistic (narrow). The episode columns and Table AI-3 count each episode once.
