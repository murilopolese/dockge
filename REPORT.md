# Dockge Under the Hood

Dockge is a monorepo with three TypeScript packages in one repo, sharing a single `package.json` (ES Modules + TypeScript, no per-package builds).

```mermaid
flowchart TB
    subgraph Repo
        FE["frontend/<br/>Vue 3 SPA (Vite)"] -->|"socket.io-client"| BE["backend/<br/>Express + socket.io server"]
        FE -.->|imports| COM["common/<br/>shared types + AgentSocket"]
        BE -.->|imports| COM
        BE -->|"docker CLI / compose"| DK["Docker engine<br/>(docker.sock)"]
        BE -->|"sqlite (redbean-node)"| DB["./data/dockge.db"]
        BE -->|"socket.io-client (agents)"| AG["Other Dockge instances"]
    end
```

## 1. Top-level structure

| Folder | Role |
|---|---|
| `frontend/` | Vue 3 SPA. Built by Vite to `frontend-dist/`, which the backend serves statically in production. |
| `backend/` | Express HTTP server + socket.io server on port 5001. All business logic lives here. |
| `common/` | Code shared by both sides — `util-common.ts` and notably `agent-socket.ts` (the "AgentSocket" event-bus used on both ends of the agent channel). |
| `extra/` | Dev/release scripts (version bumping, docker test, password reset CLI, etc.). |
| `docker/` | Dockerfiles (production images embed `frontend-dist/` into `/app/frontend-dist`). |

There are **no REST endpoints of substance** — everything except serving static files happens over a single socket.io connection.

## 2. Backend layout

- `backend/index.ts` → entry point, boots `DockgeServer`.
- `backend/dockge-server.ts` → the heart. Creates Express + HTTP(S) server, mounts routers, serves `frontend-dist`, creates the socket.io server, and on every connection:
  - builds a per-connection `AgentManager`,
  - registers all socket handlers,
  - handles auto-login when `disableAuth` is on (lines 302–309).
- `backend/socket-handlers/`:
  - `main-socket-handler.ts` — **login/setup/JWT, settings, password change, composerize**.
  - `manage-agent-socket-handler.ts` — add/remove Dockge agents.
  - `agent-proxy-socket-handler.ts` — routes `"agent"` events: local execution, proxy to a remote agent, or broadcast to all endpoints.
- `backend/agent-socket-handlers/` — the handlers that run per-endpoint (i.e., also run *on agents*): `docker-socket-handler.ts` (deploy/start/stop/restart/delete/getStack/serviceStatus/dockerStats…) and `terminal-socket-handler.ts` (interactive terminals).
- `backend/stack.ts` — the Stack model. Stacks are **pure filesystem**: `<stacksDir>/<name>/compose.yaml` + `.env`. No stack data in the DB. `checkYaml` validates on save; `deploy()` shells out to `docker compose`.
- `backend/terminal.ts` — PTY sessions (`node-pty`) feeding xterm.js output.
- `backend/agent-manager.ts` — one instance per client socket; connects to remote Dockge instances as a *socket.io client* and relays their events back.
- `backend/models/` — `user.ts` (JWT creation) and `agent.ts`; database via `redbean-node`/knex into SQLite (`data/dockge.db`), with migrations in `backend/migrations/`.
- `backend/routers/main-router.ts` — only serves `index.html` and `robots.txt`.

## 3. Frontend layout

- `frontend/src/main.ts` — app bootstrap; registers router, i18n, toasts; the root component holds global login state.
- `frontend/src/mixins/socket.ts` — **the single most important file for frontend work**. It's a Vue mixin mixed into components that need the socket. It owns:
  - the one global `socket.io-client` connection,
  - login/logout/token storage,
  - the `AgentSocket` (client side) that receives events wrapped in the `"agent"` envelope,
  - reactive `stackList`, `allAgentStackList`, `agentList`, `agentStatusList` data,
  - terminal binding (`terminalMap`, xterm instances).
- `frontend/src/pages/` — route pages: `Setup`, `Dashboard`/`DashboardHome`, `Compose`, `Console`, `ContainerTerminal`, `Settings`.
- `frontend/src/components/` — `Login.vue`, `StackList/StackListItem`, `Terminal.vue`, `DockerStat.vue`, `TwoFADialog.vue`, settings sub-components, etc.
- `frontend/src/router.ts` — vue-router routes (note `/compose/:stackName/:endpoint` — the endpoint is part of the URL).
- `frontend/vite.config.ts` — dev server on port **5000** (backend runs on **5001**); injects `FRONTEND_VERSION` at build time (frontend/backend version mismatch triggers a page reload).

Build/run: `npm run dev` starts the backend (tsx watch, port 5001) and the Vite dev server (port 5000) concurrently; in dev the frontend connects to `location.hostname:5001` explicitly (see `socket.ts` lines 159–164).

## 4. Authentication flow

Everything is authenticated over the **single socket.io connection**, not HTTP headers:

1. **First-time setup** — if the `user` table is empty, the server emits `"setup"` on connect, and the frontend routes to `/setup`. The `setup` socket event creates the user with a bcrypt hash (`generatePasswordHash`).
2. **Login** — frontend emits `login {username, password, token?}`. Backend:
   - rate-limits via `loginRateLimiter`,
   - verifies password (`bcryptjs`, with transparent rehash),
   - optionally handles 2FA TOTP (reused from Uptime Kuma),
   - on success calls `server.afterLogin(socket, user)` → sets `socket.userID`, joins room `user.id`, pushes `info`, stack list, agent list — **and returns a JWT**: `User.createJWT` signs `{username, h: shake256(password)}` with `server.jwtSecret` (stored in the `setting` table, generated at first boot).
3. **Token persistence** — the frontend stores the JWT in `localStorage` or `sessionStorage` (depending on the "remember me" checkbox), **not** a cookie.
4. **Reconnect/session restore** — on every socket `connect`, the frontend emits `loginByToken`. The backend verifies the JWT **and** re-derives `shake256(user.password)` to compare with the `h` claim — so a token is invalidated automatically when the password changes.
5. **Authorization on every event** — there is no middleware; each handler explicitly calls `checkLogin(socket)`, which just checks `socket.userID` is set (the in-memory state of the connection). Sensitive actions (`changePassword`, disabling auth, agent management) additionally use `doubleCheckPassword` to re-verify the current password.
6. **disableAuth mode** — server auto-logs-in as the single admin user and emits `autoLogin`; the frontend stores the sentinel value `"autoLogin"` as the token.
7. **Transport-level guards** — socket.io `allowRequest` rejects browser connections whose `Origin` header host doesn't match the `Host` header (CSRF-ish cross-origin WebSocket protection), bypassable in dev or via `UPTIME_KUMA_WS_ORIGIN_CHECK=bypass`. CORS `origin: "*"` is only allowed when `NODE_ENV=development`.

```mermaid
sequenceDiagram
    participant UI as Frontend (Vue)
    participant S as Server (socket.io)
    UI->>S: connect()
    S-->>UI: info / setup?
    alt has stored JWT
        UI->>S: loginByToken(jwt)
        S->>S: verify JWT + shake256(password) match
        S-->>UI: ok + info, stackList, agentList
    else
        UI->>S: login(username, password)
        S-->>UI: ok, token=JWT
        UI->>UI: store token (local/sessionStorage)
    end
    Note over UI,S: every subsequent event handler calls checkLogin(socket)
```

## 5. Data exchange model

**Request/response:** socket.io events with an acknowledgment callback. The universal response shape is `{ok: boolean, msg?: string, msgi18n?: boolean, ...payload}`. `msg` is often an i18n key translated on the frontend (`toastRes` in `main.ts`).

**Push/server-initiated:** `stackList` (re-broadcast every 10s by a cron and after every mutating operation), `stackStatusList`, `info`, `agentStatus`, `agentList`, `refresh`, and terminal streaming via `terminalWrite`.

**The "agent" envelope** is the clever bit that unifies local and remote operations:

- Frontend emits `socket.emit("agent", endpoint, eventName, ...args)`.
- Backend `AgentProxySocketHandler` decides:
  - `endpoint === ""` or matches this connection's endpoint → run **locally** via `agentSocket.call(...)` (the same `AgentSocket` class from `common/agent-socket.ts` used on both sides);
  - a remote endpoint → `AgentManager.emitToEndpoint`, which forwards to the remote Dockge as `client.emit("agent", endpoint, eventName, ...args)`;
  - `"*"` (ALL_ENDPOINTS) → broadcast to all agents.
- Events coming *back* from agents are re-wrapped and the server injects `endpoint` into the payload (`emitAgent` in `dockge-server.ts`), so the frontend can attribute data (`stackName + "_" + endpoint` keys in `completeStackList`).

So the frontend never needs to know whether an operation runs locally or remotely — it just always uses the `"agent"` channel.

**Stack data:** `getStack` returns `{ok, stack: {name, status, tags?, composeYAML, composeENV, ...}}` (full JSON); the periodic `stackList` uses `toSimpleJSON` (no file contents) for the dashboard. Compose/ENV contents live only in files, read lazily by the `Stack` model.

## 6. Notes for modifying / running an alternative frontend

Given the goal of adjusting the frontend or running an alternative version side-by-side with the original:

1. **Alternative frontend running side-by-side is quite feasible** because:
   - The API is entirely socket.io + one JWT — no cookies, no CSRF token, no REST surface to replicate.
   - In **development mode** the server allows `origin: "*"` and bypasses origin checks, so a second SPA served by its own Vite dev server (any port) can connect to `ws://host:5001` directly. Just replicate the `login`/`loginByToken`/`agent` protocol (largely defined by `main-socket-handler.ts`, `docker-socket-handler.ts`, `terminal-socket-handler.ts` and the client mixin).
   - For **production side-by-side**, you'd need the origin check to pass: either serve your alternative frontend from the *same host:port* (e.g., mount it under a path in a reverse proxy in front of Dockge, or patch `allowRequest`/`cors` in `dockge-server.ts` to accept your origin), or set `UPTIME_KUMA_WS_ORIGIN_CHECK=bypass` (understood by Dockge despite the Uptime Kuma name) — the latter is the quickest hack for a trusted internal network.
2. **Auth contract to replicate:** `login` → save `res.token`; on reconnect emit `loginByToken`; treat `"autoLogin"` specially; token is a plain JWT (payload has `username`, `h`) — you can decode it with `jwt-decode` to show the username, as the original does.
3. **When modifying the built-in frontend:** no changes needed in the backend — build with `npm run build:frontend` into `frontend-dist/`. Also bump-aware: if your modified frontend's `FRONTEND_VERSION` differs from the server version, the stock code reloads the page on `info.version` mismatch (watcher in `socket.ts`); keep `npm_package_version` as is or adjust that watcher.
4. **Terminal streaming** is the most stateful part: `terminalJoin` returns a scrollback buffer, then `terminalWrite` streams bytes; the frontend keeps a `Map` of xterm instances. If an alternative frontend wants terminals, reuse `@xterm/xterm` and mirror `bindTerminal/unbindTerminal`.
5. **Testing without touching the production instance:** `npm run dev` gives the whole stack locally (backend 5001 + frontend 5000) against a fresh `./data` SQLite DB and `./stacks` folder — a safe sandbox for protocol experiments.

Key files to study for frontend work, in order: `frontend/src/mixins/socket.ts`, `backend/socket-handlers/main-socket-handler.ts`, `backend/agent-socket-handlers/docker-socket-handler.ts`, `backend/socket-handlers/agent-proxy-socket-handler.ts`, and `common/agent-socket.ts`.
