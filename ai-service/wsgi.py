"""WSGI entry point: `waitress-serve --host 127.0.0.1 --port 5001 wsgi:app`, `flask --app wsgi run`.

Settings come from the environment, with ai-service/.env filling in what is not set. Without a valid
AI_SERVICE_TOKEN the import fails with ConfigError, so the server never starts unprotected.
"""

from app import create_app

app = create_app()
