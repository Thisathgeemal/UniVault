**Table AI-7. Top false negatives (anomalous test events with the lowest scores)**

| rank | score | anomaly_type | occurred_at | org_profile | template_id | event_type | hour_of_day | outcome | reason_codes | org_sessions_1h | reasons |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0.3723 | credential_multi_verifier | 2026-12-02T08:16:26.849Z | bank | kyc-verification | response_received | 13 |  |  | 2 | (none: all within 1 IQR) |
| 2 | 0.3741 | credential_multi_verifier | 2026-12-04T08:28:07.563Z | bank | employment-verification | response_received | 13 |  |  | 3 | (none: all within 1 IQR) |
| 3 | 0.3747 | repeated_failures | 2026-12-03T07:41:21.220Z | recruiter | employment-verification | response_received | 13 |  |  | 2 | (none: all within 1 IQR) |
| 4 | 0.3756 | repeated_failures | 2026-12-03T07:31:57.005Z | retailer | age-verification | response_received | 13 |  |  | 3 | (none: all within 1 IQR) |
| 5 | 0.3777 | credential_multi_verifier | 2026-12-01T06:54:25.646Z | retailer | kyc-verification | response_received | 12 |  |  | 2 | (none: all within 1 IQR) |
| 6 | 0.3780 | repeated_failures | 2026-12-05T06:39:05.388Z | recruiter | employment-verification | response_received | 12 |  |  | 3 | (none: all within 1 IQR) |
| 7 | 0.3797 | credential_multi_verifier | 2026-12-04T08:12:59.062Z | recruiter | employment-verification | response_received | 13 |  |  | 3 | (none: all within 1 IQR) |
| 8 | 0.3810 | repeated_failures | 2026-12-03T07:31:40.140Z | retailer | age-verification | request_retrieved | 13 |  |  | 3 | (none: all within 1 IQR) |
| 9 | 0.3821 | stale_status_spike | 2026-12-02T07:11:47.819Z | retailer | age-verification | response_received | 12 |  |  | 3 | (none: all within 1 IQR) |
| 10 | 0.3823 | fetch_limit_abuse | 2026-12-04T05:19:42.565Z | recruiter | employment-verification | request_retrieved | 10 |  |  | 3 | (none: all within 1 IQR) |
| 11 | 0.3824 | credential_multi_verifier | 2026-12-02T08:02:20.794Z | retailer | kyc-verification | response_received | 13 |  |  | 4 | (none: all within 1 IQR) |
| 12 | 0.3848 | credential_multi_verifier | 2026-12-02T08:15:37.921Z | bank | kyc-verification | request_retrieved | 13 |  |  | 2 | (none: all within 1 IQR) |
| 13 | 0.3849 | credential_multi_verifier | 2026-12-02T08:01:50.633Z | retailer | kyc-verification | request_retrieved | 13 |  |  | 4 | (none: all within 1 IQR) |
| 14 | 0.3852 | credential_multi_verifier | 2026-12-01T07:05:18.157Z | bank | kyc-verification | response_received | 12 |  |  | 4 | (none: all within 1 IQR) |
| 15 | 0.3862 | credential_multi_verifier | 2026-12-02T08:06:20.665Z | bank | kyc-verification | response_received | 13 |  |  | 4 | (none: all within 1 IQR) |

Ties in score are broken by row order. The CSV holds every raw contract field and all 24 engineered features (prefix f_).
