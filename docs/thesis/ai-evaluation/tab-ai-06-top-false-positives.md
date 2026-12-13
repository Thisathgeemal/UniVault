**Table AI-6. Top false positives (normal test events with the highest scores)**

| rank | score | occurred_at | org_profile | template_id | event_type | hour_of_day | outcome | reason_codes | org_sessions_1h | reasons |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0.7024 | 2026-12-01T06:54:19.870Z | bank | kyc-verification | result_viewed | 12 | accepted |  | 11 | org_status_stale_1h 0.45; org_unrecognised_device_1h 0.22; org_failure_rate_24h 0.10; org_failures_1h 0.10; org_distinct_credentials_1h 0.05 |
| 2 | 0.6966 | 2026-12-01T06:16:27.803Z | bank | kyc-verification | result_viewed | 11 | accepted |  | 17 | org_status_stale_1h 0.49; org_unrecognised_device_1h 0.24; org_failure_rate_24h 0.10; org_failures_1h 0.08; org_distinct_credentials_1h 0.05 |
| 3 | 0.6918 | 2026-12-03T13:53:44.362Z | recruiter | employment-verification | result_viewed | 19 | rejected | credential_expired | 1 | hour_of_day 0.43; org_failure_rate_24h 0.33; org_failures_1h 0.15; org_distinct_credentials_1h 0.10 |
| 4 | 0.6914 | 2026-12-01T06:40:17.321Z | bank | kyc-verification | verified | 12 | accepted |  | 13 | org_status_stale_1h 0.46; org_unrecognised_device_1h 0.22; org_failures_1h 0.12; org_failure_rate_24h 0.11; org_distinct_credentials_1h 0.05 |
| 5 | 0.6900 | 2026-12-01T06:39:23.315Z | bank | kyc-verification | session_created | 12 |  |  | 14 | org_status_stale_1h 0.41; org_unrecognised_device_1h 0.20; org_failures_1h 0.11; org_failure_rate_24h 0.10; request_fetch_count 0.07 |
| 6 | 0.6890 | 2026-12-01T06:13:50.684Z | bank | kyc-verification | verified | 11 | accepted |  | 18 | org_status_stale_1h 0.50; org_unrecognised_device_1h 0.24; org_failure_rate_24h 0.09; org_failures_1h 0.06; org_distinct_credentials_1h 0.06 |
| 7 | 0.6776 | 2026-12-01T06:12:49.095Z | bank | kyc-verification | session_created | 11 |  |  | 16 | org_status_stale_1h 0.45; org_unrecognised_device_1h 0.22; org_failure_rate_24h 0.09; request_fetch_count 0.07; org_failures_1h 0.07 |
| 8 | 0.6775 | 2026-12-01T05:53:17.766Z | bank | kyc-verification | cancelled | 11 | cancelled |  | 19 | org_status_stale_1h 0.48; org_unrecognised_device_1h 0.24; request_fetch_count 0.08; org_failure_rate_24h 0.07; org_distinct_credentials_1h 0.05 |
| 9 | 0.6767 | 2026-12-01T06:13:16.434Z | bank | kyc-verification | request_retrieved | 11 |  |  | 17 | org_status_stale_1h 0.47; org_unrecognised_device_1h 0.23; org_failure_rate_24h 0.09; org_failures_1h 0.07; org_distinct_credentials_1h 0.05 |
| 10 | 0.6724 | 2026-12-02T07:36:59.276Z | retailer | age-verification | result_viewed | 13 | accepted |  | 15 | org_status_stale_1h 0.62; org_failures_1h 0.14; org_failure_rate_24h 0.12; org_distinct_credentials_1h 0.07; org_sessions_1h 0.06 |
| 11 | 0.6723 | 2026-12-01T06:40:01.122Z | bank | kyc-verification | request_retrieved | 12 |  |  | 13 | org_status_stale_1h 0.45; org_unrecognised_device_1h 0.22; org_failures_1h 0.12; org_failure_rate_24h 0.11; org_distinct_credentials_1h 0.05 |
| 12 | 0.6720 | 2026-12-01T13:04:18.503Z | bank | employment-verification | result_viewed | 18 | accepted |  | 1 | hour_of_day 0.67; org_failure_rate_24h 0.33 |
| 13 | 0.6714 | 2026-12-01T01:50:33.673Z | recruiter | employment-verification | result_viewed | 7 | rejected | credential_expired | 1 | hour_of_day 0.49; org_failures_1h 0.18; org_failure_rate_24h 0.15; org_distinct_credentials_1h 0.11; org_seconds_since_last_session 0.07 |
| 14 | 0.6699 | 2026-12-01T06:40:17.308Z | bank | kyc-verification | response_received | 12 |  |  | 13 | org_status_stale_1h 0.45; org_unrecognised_device_1h 0.22; org_failures_1h 0.12; org_failure_rate_24h 0.11; org_distinct_credentials_1h 0.05 |
| 15 | 0.6693 | 2026-12-01T05:36:56.991Z | bank | kyc-verification | result_viewed | 11 | accepted |  | 16 | org_status_stale_1h 0.56; org_unrecognised_device_1h 0.27; org_distinct_credentials_1h 0.06; org_sessions_1h 0.05; org_failure_rate_24h 0.05 |

Reasons are APPROXIMATE (robust z of single features against the train medians, as request fields with their shares); they are not the forest's own explanation.
