"""The Isolation Forest anomaly model iforest-v1 (Decisions 077-080; docs/ai/model-iforest-v1.md).

core.py = THE score definition and the approximate reasons (used by training AND by /score);
metrics.py = PR-AUC, ROC-AUC, the threshold sweep and the threshold rule (numpy only);
data.py = the training inputs (hash-checked; refuses the test split); train.py = the grid search,
the threshold and the saved model (python -m model.train); report.py = training-report.md, the
charts and model-card.md (matplotlib, offline); loader.py = load_model(): SHA-256 BEFORE
joblib.load, version and feature checks; latency.py = the /score timing script.

The service imports core and loader only (numpy, scikit-learn, joblib); never yaml or matplotlib.
"""
