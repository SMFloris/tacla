# Tacla backend

Go backend for Tacla with SQLite persistence, REST administration, WebSocket
events, and one InspIRCd bridge connection per organization.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the complete internal design,
runtime flows, security boundaries, and current limitations.

## Run

```sh
go run ./cmd/server
```

The API listens on `http://localhost:8080` by default. Database migrations run
at startup and a new database starts empty.

| Variable | Default |
| --- | --- |
| `HTTP_ADDR` | `:8080` |
| `DATABASE_PATH` | `data/tacla.db` |
| `VICTORIALOGS_URL` | `http://127.0.0.1:9428` |
| `AUTH_SESSION_TTL` | `168h` (7 days) |
| `AUTH_COOKIE_SECURE` | `false` (set `true` behind HTTPS) |
| `IRC_ADDRESS` | `127.0.0.1:6667` |
| `IRC_PASSWORD` | empty |
| `IRC_TLS` | `false` |
| `IRC_TLS_INSECURE` | `false` |
| `IRC_SYNC_INTERVAL` | `15s` |

## REST API

Base path: `/api/v1`. Requests and responses use JSON. Apart from `/healthz`
and login, every REST and WebSocket route requires an authenticated session.

### Authentication

```http
POST /api/v1/auth/login
Content-Type: application/json

{"name":"alice","password":"password123"}
```

Successful login returns the current user, `expires_at`, and `csrf_token`, and
sets an HttpOnly, SameSite=Strict session cookie. The database stores only a
SHA-256 hash of the random session token. Browser clients must include the
cookie and send `X-CSRF-Token: {csrf_token}` on POST, PUT, PATCH, and DELETE.

| Method | Path | Result |
| --- | --- | --- |
| `POST` | `/auth/login` | Create a session |
| `GET` | `/auth/session` | Restore the current session |
| `POST` | `/auth/logout` | Revoke the session (`204`) |

Login failures return the same `401` response for unknown users and incorrect
passwords. Sessions are revoked when their user is deleted and expired
sessions are removed by a worker in the backend process.

Users only see organizations where they are members. Public channels are
available to organization members; private channels and their message history
require a channel-user assignment. Organization admins can administer their
organization's users, memberships, and channels. Creating an organization via
REST automatically makes the caller its first admin.

| Resource | Path | Create/update body |
| --- | --- | --- |
| Organizations | `/organizations` | `{"name":"Acme"}` |
| Users | `/users` | `{"name":"alice","password":"password123"}` |
| Organization users | `/organization-users` | `{"user_id":2,"org_id":1,"role":"admin"}` |
| Channels | `/channels` | `{"org_id":1,"type":"normal","name":"general","is_public":false,"user_ids":[1,2]}` |
| Channel users | `/channel-users` | `{"user_id":2,"channel_id":3,"last_read_timestamp":"2026-07-26T10:00:00Z"}` |

Every resource supports:

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/resource` | List resources |
| `POST` | `/resource` | Create and return a resource (`201`) |
| `GET` | `/resource/{id}` | Get one resource |
| `PUT` | `/resource/{id}` | Replace mutable fields and return the resource |
| `DELETE` | `/resource/{id}` | Delete the resource (`204`) |

Every resource ID is a positive SQLite integer generated with `AUTOINCREMENT`.
Create requests do not accept an `id`. User passwords require at least eight
characters and are never returned. On user updates, omit `password` to retain
the current password.

Allowed values:

- Organization-user `role`: `admin` or `user`
- Channel `type`: `normal` or `dm`

List filters:

- `/organization-users?org_id={id}`
- `/channels?org_id={id}`
- `/channel-users?channel_id={id}`

A user can only be assigned to a channel in an organization they belong to.
`user_ids` is accepted when creating a private channel and creates all listed
channel-user assignments in the same transaction. Organization admins may add
members to private channels. A regular user may assign themselves to a public
channel, but cannot self-join a private channel.
Deleting a parent resource cascades to its assignments. Channel responses also
contain:

```json
{"irc_name":"#org-{org_id}-chan-{channel_type}-{channel_id}"}
```

Errors use `{"error":"message"}`. Common status codes are `400` for malformed
JSON, `401` for missing/expired authentication, `403` for insufficient access
or invalid CSRF, `404` for missing resources, `409` for uniqueness conflicts,
and `422` for invalid values or relationships. Health check: `GET /healthz`.

### Message history

```http
GET /messages?org_id=ORG_ID&channel_id=CHANNEL_ID&timestamp=RFC3339&search=TEXT
```

`org_id` and `channel_id` are required. `timestamp` is an optional inclusive
start time, and `search` is an optional case-insensitive substring search over
the message text (for example, `search=hel` matches `hello`). The route returns
up to 200 of the most recent matching messages
from VictoriaLogs in chronological order. The equivalent versioned route is
`GET /api/v1/messages`.

`last_read_timestamp` on channel-user POST and PUT requests is optional, must
be RFC3339, and is returned normalized to UTC. Omit it or send `null` to store
no read timestamp. `POST /channel-users` is available as an unversioned alias
for `POST /api/v1/channel-users`.

## WebSocket API

Connect with an existing organization membership:

```text
ws://localhost:8080/api/v1/ws?organization_id={org_id}
```

The session cookie supplies the user identity; the client cannot select a user
through the query string. Send an IRC channel message with:

```json
{"type":"send_message","channel_id":3,"content":"Hello"}
```

Organization members may access public channels; private channels require a
channel-user assignment. Incoming IRC messages produce:

```json
{
  "type": "message",
  "organization_id": 1,
  "channel_id": 3,
  "sender": "alice",
  "content": "Hello",
  "at": "2026-07-26T12:00:00Z"
}
```

Messages accepted for IRC delivery produce the same fields with type
`message_sent` and `user_id` instead of `sender`.

## Administration CLI

The `tacla` binary writes to `DATABASE_PATH` and is included in the backend
container:

```sh
docker compose exec backend tacla organizations create --name "Acme"

printf '%s\n' 'password123' | \
  docker compose exec -T backend tacla users create \
    --name alice --password-stdin

docker compose exec backend tacla channels create \
  --organization-id ORGANIZATION_ID \
  --type normal \
  --name general \
    --is-public
```

For an initial authenticated administrator, create the resources in this
order (use the IDs printed by each command):

```sh
printf '%s\n' 'password123' | docker compose exec -T backend \
  tacla users create --name alice --password-stdin
docker compose exec backend tacla organizations create --name Acme
docker compose exec backend tacla organization-users create \
  --organization-id ORGANIZATION_ID --user-id USER_ID --role admin
```

Use `tacla --help` for all options. Run tests with `make test` and build both
binaries with `make build`.
