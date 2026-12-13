"""Versions the service reports (GET /health) and speaks (every request and response)."""

from typing import Final

SERVICE_NAME: Final = "univault-ai"
# The service's own version (semantic versioning); bump with every release of ai-service.
SERVICE_VERSION: Final = "0.4.0"
# THE contract version (docs/api/ai-service/README.md §6): additive = minor, breaking = major.
# The newest one, reported by GET /health; a score response echoes the version of its request.
CONTRACT_VERSION: Final = "1.2"
# Every version the service accepts (each older one = the next without its additive fields).
SUPPORTED_CONTRACT_VERSIONS: Final = ("1.0", "1.1", "1.2")
