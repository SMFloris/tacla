# Tacla frontend

React/Vite IRC client for soju's cookie-authenticated HTTP API and raw IRC
WebSocket endpoint.

The Slack-style left rail lists connected IRC networks. Its plus button opens
the network directory served by `GET /api/v1/networks`. Connections are
created, updated, and deleted through the `/api/v1/connections` endpoints; the
workspace refreshes the rail from `GET /api/v1/connections`.

For development, start soju on port 8080 and run:

```sh
npm install
npm run dev
```

The frontend Dockerfile also provides a `dev` target. The root Compose file
uses it with `npm run vite`, bind-mounts this directory, and publishes Vite as
`http://localhost:3000` with hot reload enabled.

Vite proxies `/api`, `/ws`, and `/healthz` to `http://localhost:8080`. In the
Compose image, nginx proxies those paths to the `soju` service. Set
`VITE_API_URL` only when the browser should connect to a different externally
reachable soju origin; credentials are always sent with requests.

Production build:

```sh
npm run typecheck
npm run build
```
