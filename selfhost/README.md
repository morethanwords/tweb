# Chat Local — independent Web K adaptation

GPL-3.0-only. Upstream Web K remains intact. This prototype uses its actual pattern.svg and tgico.woff, and adapts its sidebar/header/bubble dimensions, but replaces the MTProto-dependent components with a small independent client. No Telegram credentials, network calls or imported Telegram sessions.

Features: administrator-provisioned users and private rooms, membership-scoped text history, persistent SQLite WAL, authenticated WebSocket refresh, cookie sessions, same-origin mutation checks, responsive UI. One Uvicorn worker. No file uploads, E2EE, voice/video calls, public registration, or Telegram feature parity. TLS is required. Suitable for controlled LAN evaluation only, not public production deployment.

## Deployment
Use the existing Stacks .env (not an additional runtime env file). Set CHAT_LOCAL_ORIGIN=https://chat-local.mini.local, CHAT_LOCAL_DB=/data/chat.sqlite3, CHAT_LOCAL_CONTAINER_DATA_DIR=/data, CHAT_LOCAL_DATA_DIR to a private absolute host directory writable by uid 1000, reuse the existing PYTHON_IMAGE, CHAT_LOCAL_IMAGE=local/chat-local:0.1.0, CHAT_LOCAL_NETWORK=stacks_net. The existing Caddy must reverse proxy the configured HTTPS origin to chat-local:8000 on stacks_net. No host port is published. Ensure DNS and trusted Caddy CA. Do not deploy to an untrusted or shared network. Configure TLS and proxy before attempting login.

Run from fork checkout:
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local build
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local up -d --wait
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local exec chat-local python backend.py add-user alice
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local exec chat-local python backend.py add-user bob
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local exec chat-local python backend.py add-room 'Private chat' alice bob

Passwords are prompted; do not pass them on the command line. Database is not end-to-end encrypted. Back up via SQLite online backup rather than copying only the main WAL database file. No automatic stack sync or proxy modification.

## Tests
Run from the root of the checkout before deployment:
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local --profile test build chat-local-test

The test image is separate from runtime and uses disposable SQLite data. Runtime image has no test dependencies. Tests cover login, secure cookies, CSRF origin, membership checks, message idempotence/persistence, WebSocket refresh and static assets.

The Compose test profile can build the test image without running a test service:
    docker compose --env-file /opt/stacks/.env -f selfhost/compose.yml -p chat-local --profile test build chat-local-test

Runtime uses existing Stacks PUID/PGID. Ensure the private data directory belongs to that UID/GID. See Caddyfile.example for a dedicated site using CHAT_LOCAL_ORIGIN and CHAT_LOCAL_UPSTREAM (normally chat-local:8000); pass those two variables explicitly to Caddy, not the whole .env. The parent stack remains unchanged until its own configuration is reviewed and integrated. The standalone Compose variables are not yet part of the parent configuration generator.

## Canonical Stacks runtime
Parent Compose uses its existing app-build-args, python-bin, vol-python-venv and app-healthcheck anchors. INSTALL_PYTHON_REQUIREMENTS=0 skips package installation in the runtime image. The host venv must already contain compatible FastAPI, Uvicorn and WebSocket dependencies from selfhost/requirements.txt. Validate the installed shared dependencies and run the API tests using the shared interpreter before replacing the live container. Do not downgrade installed Flask/Win11 dependencies to satisfy this manifest; resolve incompatible requirements first. The independent test Dockerfile still installs its dependencies in an isolated build. No host root, Docker socket, private env file or other applications' data are mounted into Chat Local.

The shared-venv regression uses the already installed host packages without installing the standalone pins. The standalone manifest is retained for isolated builds only. Do not run pip install -r selfhost/requirements.txt against the shared venv; its exact standalone versions may differ. The ASGI startup is initialized through FastAPI lifespan, including during TestClient tests.
