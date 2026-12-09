"""Run the service with waitress on the CONFIGURED loopback host and port (python serve.py).

Unlike the waitress-serve command (whose default host is 0.0.0.0: always pass --host 127.0.0.1),
this cannot listen on another interface: ServiceConfig refuses a non-loopback AI_SERVICE_HOST.
"""

from waitress import serve

from app import create_app
from app.config import MAX_BODY_BYTES, ServiceConfig, load_environment

if __name__ == "__main__":
    config = ServiceConfig.from_env(load_environment())
    serve(
        create_app(config),
        host=config.host,
        port=config.port,
        max_request_body_size=MAX_BODY_BYTES,
        ident="univault-ai",
    )
