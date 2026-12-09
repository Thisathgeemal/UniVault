"""Versions the service reports (GET /health) and speaks (every request and response)."""

from typing import Final

SERVICE_NAME: Final = "univault-ai"
# The service's own version (semantic versioning); bump with every release of ai-service.
SERVICE_VERSION: Final = "0.1.0"
# THE contract version (docs/api/ai-service/README.md §6): additive = minor, breaking = major.
CONTRACT_VERSION: Final = "1.0"
