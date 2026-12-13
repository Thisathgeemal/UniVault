# Scoring latency: iforest-v1

Measured by `python -m model.latency` on Windows 11, Python 3.13.14. In-process (Flask test client, no
network): validation, feature vector, model and response. Varies by machine and load.

| what | calls | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|
| POST /score (in-process) | 1000 | 4.53 | 11.969 | 12.792 | 25.783 |
| scorer only | 1000 | 4.0 | 10.375 | 10.947 | 40.465 |
