**Table AI-3. Episode-level detection (an episode is detected when >= 1 of its events is flagged) and time to first detection (detected episodes only)**

| Scenario | Episodes | Detected (iforest-v1) [Wilson CI] | Median events to detection | Median minutes | Max minutes | Detected (baseline-0) |
|---|---|---|---|---|---|---|
| burst sessions | 5 | 0.2000 [0.0362, 0.6245] | 115.0000 | 9.4757 | 9.4757 | 0/5 |
| multi-verifier | 5 | 0.4000 [0.1176, 0.7693] | 24.0000 | 19.9453 | 20.6912 | 2/5 |
| fetch-limit abuse | 3 | 0.0000 [0.0000, 0.5615] | n/a | n/a | n/a | 3/3 |
| odd-hour activity | 5 | 0.8000 [0.3755, 0.9638] | 15.0000 | 31.8078 | 70.9337 | 0/5 |
| repeated failures | 5 | 1.0000 [0.5655, 1.0000] | 35.0000 | 20.3431 | 49.8635 | 5/5 |
| stale-status spike | 3 | 1.0000 [0.4385, 1.0000] | 23.0000 | 14.5749 | 18.6595 | 3/3 |
| unrecognised device | 5 | 1.0000 [0.5655, 1.0000] | 20.0000 | 17.7168 | 25.1941 | 1/5 |
| all | 31 | 0.6452 [0.4695, 0.7888] | 23.0000 | 18.9294 | 70.9337 | 14/31 |

Events and minutes are counted from the episode's first event in time order. With 3-5 episodes per scenario the per-scenario intervals are very wide.
