"""Feature engineering for verification-event anomaly detection (feature set v1, Decision 076).

registry.py = THE definition of every feature; transformer.py = FeatureTransformer (fit on train,
transform anywhere, JSON params, no pickle); serving.py = a contract request as the transformer's
raw columns (the /score path); data.py = the dataset CSV reader; build.py + report.py = the offline
matrices and the feature report (python -m features.build). numpy only in what the service
imports (registry, transformer, serving); matplotlib only in report.py (offline).
"""
