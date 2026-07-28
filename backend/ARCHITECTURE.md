# Tacla backend architecture

This document describes the current Go backend as implemented. It covers the
runtime process, package boundaries, data model, security rules, HTTP and
WebSocket paths, IRC integration, VictoriaLogs history, background work,
administration CLI, deployment, testing, and known limitations.

## 1. System role

The backend is a modular monolith: one Go module and one long-running binary
contain the HTTP API, authentication, authorization, WebSocket server, IRC
adapter, and background workers. A second binary built from the same module is
an administration CLI.

The backend coordinates four kinds of state:

- SQLite is the source of truth for organizations, users, permissions,
  channels, read state, and login sessions.
- InspIRCd carries live IRC messages. The backend maintains one IRC connection
  per organization and joins every Tacla channel belonging to that
  organization.
- An in-memory hub fans live IRC and send-confirmation events out to browser
  WebSocket connections.
- VictoriaLogs stores IRC history. The InspIRCd module performs ingestion;
  the Go backend only authorizes and queries history.

```text
Browser SPA
  |-- REST + session cookie ------> Chi HTTP API ------> SQLite
  |-- WebSocket ------------------> realtime handler --> in-memory hub
  |                                      |
  |                                      v
  |                                 IRC manager <------> InspIRCd
  |                                                        |
  |-- GET /messages --------------> messages handler       |
                                         |                 v
                                         +----------> VictoriaLogs
```

There is no separate job service, session service, or IRC service. All
background activity runs in the server process and stops with it.

## 2. Repository and package layout

```text
backend/
  cmd/server/              server process entry point
  cmd/tacla/               administration CLI entry point
  internal/admincli/       direct-SQL operational commands
  internal/api/            JSON, ID parsing, and shared error helpers
  internal/auth/           login sessions, cookies, CSRF, cleanup worker
  internal/authz/          reusable database-backed permission checks
  internal/channelmembers/ channel-user CRUD and read timestamps
  internal/channels/       channel CRUD and IRC channel naming
  internal/config/         environment configuration
  internal/database/       SQLite opening, pragmas, and schema creation
  internal/httpserver/     top-level Chi router and HTTP middleware
  internal/irc/            organization IRC connections and message adapter
  internal/memberships/    organization-user CRUD
  internal/messages/       authorized VictoriaLogs history queries
  internal/organizations/  organization CRUD
  internal/realtime/       in-memory event hub and WebSocket protocol
  internal/users/          user CRUD and password management
  Dockerfile               static builds and non-root runtime image
  Makefile                 local run, test, build, and formatting commands
  README.md                concise operations and API reference
```

The feature packages own their HTTP models, validation, SQL, and routes. There
is no ORM, repository abstraction, dependency injection framework, or global
service locator. Handlers receive the concrete dependencies they need, usually
`*sql.DB`; integration-facing handlers also receive interfaces or clients.

## 3. Process startup and shutdown

`cmd/server/main.go` performs startup in this order:

1. Create a JSON `slog` logger writing to stdout.
2. Load and validate environment configuration.
3. Create a root context cancelled by `SIGINT` or `SIGTERM`.
4. Open SQLite, configure it, and execute the schema statements.
5. Create the authentication manager and start its session cleanup worker.
6. Create the in-memory real-time hub.
7. Create the IRC manager and start its synchronization worker.
8. Create the WebSocket handler, using the IRC manager as its message sender.
9. Create the VictoriaLogs message-history handler with a 10-second HTTP
   client timeout.
10. Assemble the Chi router and start `http.Server` in a goroutine.
11. Wait until the root context is cancelled.

Shutdown gives the HTTP server up to 10 seconds to drain. Cancelling the root
context stops the cleanup and IRC synchronization loops. The IRC manager sends
`QUIT`, closes all IRC sockets, and ends their reader goroutines. SQLite is
closed when `main` returns.

The HTTP server uses a 5-second header timeout and a 60-second idle timeout.
It deliberately has no server-wide read or write timeout because WebSockets
are long-lived. REST routes instead have a 30-second Chi timeout, and decoded
JSON bodies are capped at 1 MiB.

## 4. Configuration

Configuration is environment-only. Invalid booleans, durations, or
non-positive worker/session durations prevent startup.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HTTP_ADDR` | `:8080` | HTTP listen address |
| `DATABASE_PATH` | `data/tacla.db` | SQLite file path |
| `VICTORIALOGS_URL` | `http://127.0.0.1:9428` | VictoriaLogs base URL |
| `AUTH_SESSION_TTL` | `168h` | Login session lifetime |
| `AUTH_COOKIE_SECURE` | `false` | Use a Secure `__Host-` cookie |
| `IRC_ADDRESS` | `127.0.0.1:6667` | InspIRCd TCP address |
| `IRC_PASSWORD` | empty | Optional IRC `PASS` value |
| `IRC_TLS` | `false` | Connect to IRC using TLS |
| `IRC_TLS_INSECURE` | `false` | Skip IRC certificate verification |
| `IRC_SYNC_INTERVAL` | `15s` | Database-to-IRC reconciliation period |

`IRC_TLS_INSECURE=true` is intended only for controlled development
environments. Production deployments should enable secure cookies behind
HTTPS and use verified TLS for IRC when IRC leaves a trusted network.

## 5. SQLite data model

SQLite is accessed through `database/sql` and the pure-Go `modernc.org/sqlite`
driver. Opening the database performs the following setup:

- Create the parent directory with mode `0750` when needed.
- Enable foreign keys.
- Enable WAL journaling.
- Set a 5-second busy timeout.
- Restrict the pool to one open connection. This serializes database work and
  avoids SQLite write-contention surprises inside the monolith.

All timestamps written by Go use UTC RFC3339 with nanosecond precision. All
entity primary keys are positive SQLite `INTEGER PRIMARY KEY AUTOINCREMENT`
values. API callers cannot choose IDs.

### 5.1 Tables

`organizations`

- `id`: generated primary key
- `name`: required and globally unique
- `created_at`, `updated_at`

`users`

- `id`: generated primary key
- `name`: required, globally unique, and used as the login name
- `password_hash`: bcrypt hash; plaintext is never stored or returned
- `created_at`, `updated_at`

`organization_users`

- `id`: generated primary key
- `user_id`: cascading foreign key to `users`
- `org_id`: cascading foreign key to `organizations`
- `role`: `admin` or `user`
- `created_at`, `updated_at`
- unique `(user_id, org_id)` pair

`channels`

- `id`: generated primary key
- `org_id`: cascading foreign key to `organizations`
- `type`: `normal` or `dm`
- `name`: display name
- `is_public`: SQLite boolean constrained to `0` or `1`
- `created_at`, `updated_at`
- unique `(org_id, name)` pair

`channel_users`

- `id`: generated primary key
- `user_id`: cascading foreign key to `users`
- `channel_id`: cascading foreign key to `channels`
- `last_read_timestamp`: nullable normalized RFC3339 value
- `created_at`
- unique `(user_id, channel_id)` pair

`auth_sessions`

- `token_hash`: SHA-256 hash of the random browser token and primary key
- `csrf_token`: independent random CSRF secret
- `user_id`: cascading foreign key to `users`
- `expires_at`, `created_at`

Indexes cover organization memberships by organization, channels by
organization, channel memberships by channel, and sessions by user and expiry.
Deleting a user, organization, or channel cascades through dependent records.

### 5.2 Schema lifecycle

Schema setup currently consists of idempotent `CREATE TABLE IF NOT EXISTS` and
`CREATE INDEX IF NOT EXISTS` statements executed at startup. There is no
versioned migration ledger and no automatic conversion of an incompatible old
schema. A structural schema change therefore requires either a deliberate
migration implementation or recreating the database.

## 6. HTTP stack

The top-level router uses `net/http` and Chi. Middleware is installed in this
order:

1. Chi request ID
2. real client IP extraction
3. structured access logging with method, path, status, duration, and request ID
4. panic recovery with a server-side stack trace and a generic JSON `500`

`GET /healthz` only checks `db.PingContext`; it does not check InspIRCd or
VictoriaLogs connectivity.

All JSON responses set `Content-Type: application/json`. Request decoding
rejects unknown fields, malformed input, multiple JSON values, and bodies over
1 MiB. IDs in URLs and query parameters must be positive base-10 integers.

Database errors are translated centrally:

- missing row: `404`
- uniqueness violation: `409`
- foreign-key or relationship violation: `422`
- check-constraint violation: `422`
- other database error: generic `500`

The REST administration and message routes require authentication and have a
30-second request timeout. The WebSocket handshake requires authentication but
is outside that timeout group.

### 6.1 Route topology

| Route | Authentication | Owner |
| --- | --- | --- |
| `GET /healthz` | no | top-level router |
| `/api/v1/auth/login` | no | authentication manager |
| `/api/v1/auth/session`, `/logout` | session | authentication manager |
| `/api/v1/organizations/*` | session + CSRF for writes | organizations |
| `/api/v1/users/*` | session + CSRF for writes | users |
| `/api/v1/organization-users/*` | session + CSRF for writes | memberships |
| `/api/v1/channels/*` | session + CSRF for writes | channels |
| `/api/v1/channel-users/*` | session + CSRF for writes | channel members |
| `GET /api/v1/messages` | session | VictoriaLogs history handler |
| `/api/v1/ws` | session on handshake | WebSocket handler |

`/messages` is an unversioned alias for `GET /api/v1/messages`.
`/channel-users` is an unversioned alias for the channel-user resource.

## 7. Authentication and session security

Login accepts a unique user name and password. Passwords are bcrypt hashed.
The login path performs a dummy bcrypt comparison for unknown users so unknown
user and wrong-password cases follow similar work and return the same `401`
message.

Successful login creates two independent 32-byte random values:

- The session token is returned only as an HttpOnly, SameSite=Strict cookie.
  Only its SHA-256 hash is stored in SQLite.
- The CSRF token is stored with the session and returned in the login/session
  JSON response.

When secure cookies are disabled, the cookie is named `tacla_session`. With
secure cookies enabled it is named `__Host-tacla_session` and has the Secure
attribute. Both forms use path `/` and an expiry matching the configured TTL.

Authenticated requests resolve the cookie hash and join the session to its
user, while also checking `expires_at`. The resulting identity is put in the
request context. All authenticated methods other than `GET`, `HEAD`, and
`OPTIONS` must provide the exact CSRF value in `X-CSRF-Token`; comparison is
constant-time.

Logout deletes the session and expires the cookie. Changing a user's password
deletes all of that user's sessions. Deleting a user removes sessions through
the foreign key. A background worker deletes expired sessions every hour.

The backend does not create a default organization or user. Initial users and
memberships must be created with the trusted CLI.

## 8. Authorization model

Authorization is relationship-based and evaluated with SQLite queries on each
operation.

Organization membership grants visibility into that organization. An
organization role controls administration:

- `admin` can manage the organization, its memberships, and its channels.
- `user` receives ordinary organization and channel access.

Public channels are accessible to every organization member. A
`channel_users` row is required for an ordinary user to access a private
channel. Organization admins can administer a private channel even when they
are not assigned to it, but the frontend intentionally hides private channels
unless the current user has an assignment.

User visibility and management are scoped through shared organizations:

- A user can always view and update their own account.
- Organization peers can view each other.
- An organization admin can manage users sharing an organization with them.
- User creation requires the caller to be an admin of at least one
  organization; the new user is not automatically assigned to an organization.
- A user who is the only admin of any organization cannot be deleted.

Membership updates require the caller to be an admin of both the current and
destination organization. Demoting, moving, or deleting the final admin of an
organization is rejected.

## 9. REST feature modules

### 9.1 Organizations

Authenticated users list and retrieve only organizations where they have an
`organization_users` row. Creating an organization is transactional: the
organization and an `admin` membership for the caller are created together.
Updating or deleting requires the organization admin role.

### 9.2 Users

Lists return the caller plus users sharing an organization with the caller.
Creation requires any organization admin role. Create passwords must contain
8–72 bytes; updates may omit the password to retain it. View, update, and
delete apply the shared-organization rules above. Password hashes are never
included in API models.

### 9.3 Organization users

Lists may be filtered by `org_id` and return memberships in organizations
visible to the caller. Creation, updates, and deletion enforce organization
admin permissions and the rule that every organization retains an admin.

### 9.4 Channels

Ordinary users list public channels and assigned private channels in their
organizations. Organization admins receive all channels for organizations they
administer; the frontend applies the stricter assignment filter when rendering
private channels.

Channel creation requires organization admin permission. A private channel may
include `user_ids`; channel creation and all requested assignments occur in one
transaction. Every selected user must already belong to the organization or
the transaction is rolled back. Duplicate IDs in the input are collapsed.
`user_ids` is rejected for public channels.

Channel updates require admin permission in both the old and new organization
when moving a channel. Deletion requires admin permission. Every response also
contains the derived IRC channel name.

### 9.5 Channel users and read state

Assignments may be listed by `channel_id`. An organization admin can add an
eligible organization user to any channel. An ordinary user can add only
themselves and only to a public channel. A self-join attempt for a private
channel returns `403` and requires an invitation.

An admin can update assignments. A regular user can update only their own
existing assignment without changing its user or channel; this is how the
frontend writes `last_read_timestamp`. Timestamps are validated as RFC3339 and
normalized to UTC. Admins can remove assignments, and users can remove their
own assignment.

## 10. IRC adapter

The IRC manager reconciles SQLite organizations and channels immediately at
startup and then at `IRC_SYNC_INTERVAL`.

### 10.1 Connection ownership

There is one shared IRC client per organization, stored in an in-memory map
keyed by numeric organization ID. The initial nick is `tacla_<org_id>`, capped
at 15 characters. The client optionally sends `PASS`, then `NICK` and `USER`,
and waits up to 10 seconds for numeric `001`. Registration errors, IRC `ERROR`,
and 4xx/5xx numerics fail the connection. Registration and steady-state reads
answer IRC `PING` with `PONG`.

Dead clients are removed during the next reconciliation and reconnected. An
organization deletion closes its connection. Channel additions and removals
produce `JOIN` and `PART` operations during reconciliation.

### 10.2 IRC channel mapping

Every database channel maps deterministically to:

```text
#org-{org_id}-chan-{channel_type}-{channel_id}
```

For example, organization `1`, normal channel `9` becomes
`#org-1-chan-normal-9`. The adapter joins both public and private Tacla
channels; privacy is enforced at the HTTP/WebSocket layer, not by separate IRC
connections.

### 10.3 Sending

The WebSocket handler calls `IRC Manager.Send`. The manager locates the
organization connection and joined channel, changes the shared IRC client's
nick to a deterministic per-user nick when needed, and sends `PRIVMSG`.

Per-user nicks use the numeric user ID plus a short SHA-256-derived suffix
scoped to the organization. This allows message history to map an IRC sender
back to a Tacla user. IRC writes and nick changes share a mutex so concurrent
sends cannot interleave. Carriage returns and newlines are replaced with
spaces, and outgoing content is capped at 400 bytes.

### 10.4 Receiving

The reader handles `PRIVMSG` lines for channels in its joined-channel map. It
extracts sender nick, target, and content and publishes a `message` event to
the in-memory hub with the organization and numeric channel ID. Other IRC
commands are currently ignored except `PING`.

The adapter is intentionally minimal: it does not currently model IRC topic,
mode, kick, invite, membership, presence, typing, history, or reconnect replay
as domain state.

## 11. Real-time WebSocket path

Browsers connect to `/api/v1/ws?organization_id=<id>` with the session cookie.
Before upgrading, the handler verifies that the user belongs to the requested
organization.

Each connection subscribes to the in-memory hub with a buffered channel of 64
events. A writer goroutine serializes hub events as JSON while the handler
goroutine reads browser commands. Slow subscribers do not block publishers;
when their event buffer is full, new events for that subscriber are dropped.
Events are not persisted by the hub.

The only accepted browser command is currently:

```json
{"type":"send_message","channel_id":9,"content":"Hello"}
```

Before sending, the handler trims content and verifies that the channel belongs
to the WebSocket organization and is public or assigned to the user. It then
sends through IRC and publishes an immediate `message_sent` event. IRC messages
received by the organization adapter produce `message` events.

The `Event` model has fields suitable for typing and presence, but the server
does not currently accept typing commands or produce presence state.

### Current event-scope limitation

The hub filters subscriptions by organization only. It does not re-check
channel visibility when delivering an event. Consequently, an IRC event from a
private channel is currently broadcast to every WebSocket subscriber in the
organization, even if that subscriber lacks a `channel_users` row. Sending and
history reads are authorized correctly, but event delivery needs channel-aware
filtering before the private-channel boundary is complete.

The hub is process-local. Running multiple backend replicas would create
separate subscriber sets and separate IRC managers; horizontal scaling
requires an explicit ownership and pub/sub design.

## 12. VictoriaLogs message history

The Go backend does not write messages to VictoriaLogs. The custom InspIRCd
module observes IRC events and ingests them with fields such as `app`, `event`,
`channel`, `org_id`, `channel_type`, sender metadata, action state, and message
text.

`GET /messages` and `/api/v1/messages` require numeric `org_id` and
`channel_id`. The handler first checks SQLite access using the same public-or-
assigned rule as channel access. Unauthorized or mismatched channels are not
queried.

The generated LogsQL query:

- selects `app="tacla-irc"` and `event="irc.channel_message"`;
- matches the exact derived IRC channel name;
- deliberately does not require the `org_id` stream field, retaining
  compatibility with older ingested events;
- optionally applies an escaped, case-insensitive RE2 substring filter;
- optionally sets the VictoriaLogs `start` parameter from a normalized RFC3339
  timestamp;
- sorts by `_time`, selects the response fields, and limits results to 200.

Search input is trimmed, capped at 512 characters, and escaped with
`regexp.QuoteMeta`, so user input remains literal text rather than LogsQL/RE2
syntax.

VictoriaLogs returns newline-delimited JSON. The handler scans records with a
1 MiB per-line ceiling and maps fields into the REST message model. It builds a
map of deterministic Tacla IRC nick to numeric user ID/name for all users in
the organization. When an ingested sender nick matches, history returns the
Tacla user ID and display name; unmatched IRC users retain their IRC metadata.

VictoriaLogs network failures, non-2xx responses, malformed JSON, and scan
failures become `502` responses. The HTTP client timeout is 10 seconds, within
the REST route's 30-second timeout.

## 13. Background concurrency

The server runs these concurrent activities:

- HTTP server accept and request goroutines.
- One hourly expired-session cleanup loop.
- One IRC database reconciliation loop.
- One IRC reader goroutine per connected organization.
- One WebSocket writer goroutine per browser connection.

Shared IRC maps and channel state use mutexes. Connection liveness uses an
atomic boolean. IRC writes use a dedicated mutex. The real-time hub uses an
RWMutex around subscriptions. SQLite allows one open connection, so database
operations are serialized even when callers are concurrent.

All worker loops inherit the signal-aware root context. There is no external
queue, retry table, dead-letter store, or durable worker checkpoint.

## 14. Administration CLI

`cmd/tacla` invokes `internal/admincli` and opens the same SQLite path as the
server. The image installs it as `/usr/local/bin/tacla`, so it can run with
`docker compose exec` or a one-shot container sharing the backend volume.

Supported create commands cover organizations, users, organization
memberships, and channels. IDs are always database-generated and printed as
JSON. Relationship commands accept numeric IDs. User passwords may come from a
flag or stdin; weak passwords require the explicit development-only override.

The hidden operational `--if-not-exists` option used by `tools/seed.sh` returns
the existing record for matching natural/relationship keys. This allows the
seed script to resolve generated IDs and remain idempotent.

The CLI writes directly to SQLite. It does not use HTTP authentication,
authorization, CSRF protection, or REST business flows. In particular,
creating an organization with the CLI does not automatically create an admin
membership. CLI access therefore has the same trust level as direct database
access and is intended for operators and initial bootstrap only.

## 15. Container and deployment model

The Dockerfile builds `tacla-backend` and `tacla` with Go 1.25 in a multi-stage
build. `CGO_ENABLED=0` produces static Go binaries. The runtime is Alpine with
CA certificates and runs as an unprivileged `tacla` user. `/data` is owned by
that user, port 8080 is exposed, and `tacla-backend` is the entry point.

In Compose, `/data/tacla.db` is stored in the `backend-data` named volume.
InspIRCd and VictoriaLogs are separate containers on the internal Compose
network. The frontend is static and communicates with the backend over the
published/proxied HTTP and WebSocket routes.

The current architecture assumes one backend replica. A production design
with multiple replicas must address shared WebSocket pub/sub, single ownership
of organization IRC connections, SQLite replacement or coordination, and
deduplication of sent/received events.

## 16. Tests and development workflow

Tests use Go's standard `testing` package, `httptest`, in-memory or temporary
SQLite databases, and fake HTTP transports/senders. Coverage is organized
around:

- schema and generated IDs;
- login, cookie, session revocation, and CSRF behavior;
- administration lifecycle, authorization, cascades, and private/public
  channel membership rules;
- CLI creation, password handling, generated IDs, and idempotency;
- IRC parsing, registration, sanitization, and stable per-user nicks;
- VictoriaLogs query generation, history parsing, and sender reconstruction.

Common commands:

```sh
make run
make test
make build
make fmt
```

`go test ./...` is the complete backend test command. There is currently no
live InspIRCd/VictoriaLogs end-to-end test in the Go suite; those boundaries
are exercised with parsers, fakes, and mocked HTTP transports.

## 17. Important invariants

When changing the backend, preserve these invariants unless the architecture
is intentionally redesigned:

- Every entity ID is a database-generated positive integer.
- Every channel belongs to exactly one organization.
- A channel user must also be a member of the channel's organization.
- An ordinary user cannot self-join a private channel.
- Every organization must retain at least one admin once memberships exist.
- Public/private authorization is checked before sending or reading history.
- IRC channel names are derived only from organization ID, channel type, and
  channel ID.
- Plaintext passwords and raw session tokens are never persisted.
- Unsafe authenticated HTTP methods require CSRF validation.
- REST input rejects unknown fields and oversized bodies.
- Database parents cascade to relationship rows and sessions.

The organization-only WebSocket fan-out described above is the notable current
exception to the intended private-channel isolation invariant and should be
treated as security-sensitive follow-up work.
