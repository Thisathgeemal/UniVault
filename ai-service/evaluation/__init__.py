"""One-time test evaluation of the anomaly model: python -m evaluation.run"""

# app imports model.loader at import time; importing app first keeps model.loader -> app.logging ->
# app -> model.loader from starting half-way (every evaluation module imports the loader).
import app  # noqa: F401
