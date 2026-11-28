# workspace

The s42 workspace in one container, next to MySQL and the mail server (`compose.yaml`): the workspace (dashboard, setup wizard, admin settings), the OpenID provider that is
the user database of all apps, and the apps themselves (chat, collab, cubby as Drive, contacts, calendar, assistant,
mail) behind caddy.

Sibling s42 apps live in `../`. Shared Vue UI is `@cloudron/pankow` (source: `../../utils/pankow`). The apps use
`@cloudron/tegel` (source: `../../utils/tegel`) and expect the Cloudron addon env (oidc, scim, app bridge). The OpenID
provider and the SCIM server are ported from `../../platform/box/src` (`oidc/`, `oidcserver.js`, `scimserver.js`).
Keep `src/oidc/` close to the box copy, so fixes can be carried over. The box modules it imports (`users.js`,
`apps.js`, `oidcclients.js`, `settings.js`, ...) are smaller versions here with the same function names. The state is
in MySQL (`src/database.js` creates the tables), which the mail server reads and writes too.

Do not mention Cloudron or box in code comments, s42 is a separate project.

## Architecture

Processes in the container (`src/supervisor.js` starts them, tini is PID 1):

| process | user | port | |
|---|---|---|---|
| supervisor | root | unix socket `/run/s42/supervisor.sock` | writes `/etc/hosts`, loads the caddy config, (re)starts the apps, keeps logs in `/data/logs` |
| caddy | s42-caddy | 80, 443 (published) | vhosts, Let's Encrypt certificates (HTTP-01) |
| workspace (`src/server.js`) | s42-workspace | 3000 workspace, 3001 OpenID, 3002 SCIM, 3100+ app bridges | owns all state, in MySQL (`S42_MYSQL_HOST`, `S42_MYSQL_PORT`, `S42_MYSQL_PASSWORD`) |
| apps | s42-<id> | 4001-4007 | `/data/apps/<id>` as `APP_DATA_DIR`, code in `/opt/s42/apps/<id>` |

The workspace owns the configuration and sends it to the supervisor (`src/runtime.js`, `PUT /config`) at startup and when the
domain or the enabled apps change. The supervisor keeps no state.

Setup: without a domain caddy serves the workspace on port 80 for any host. The wizard creates the owner (who is signed in by
password then), then asks for the domain and the wildcard A record. Setting the domain gets certificates for
`hub.<domain>` and `<subdomain>.<domain>` of every enabled app, starts the apps and moves the workspace to `https://hub.<domain>`;
the wizard hands over with a one-time login token (`/auth/first-login#<token>`). The IP keeps answering only
`/api/config`, `/api/setup*` and redirects everything else. `s42 reset-domain` inside the container goes back to IP mode.

Login: with a domain the workspace signs in through its own provider (`src/workspaceauth.js`, client `workspace`), which is also the SSO
session for the apps. Without a domain `POST /api/auth/login` checks the password directly.

App integration (`src/catalog.js`, `src/runtime.js`): each app gets the env the Cloudron addons would set
(`CLOUDRON_OIDC_*`, `CLOUDRON_SCIM_*`, `CLOUDRON_APP_BRIDGE_ORIGIN`, `CLOUDRON_APP_ORIGIN`, ...) plus `PORT` and
`APP_DATA_DIR`. The app bridge identifies the calling app by the port it connects to (`src/appbridge.js`). The apps
reach `https://hub.<domain>` through `/etc/hosts` entries to 127.0.0.1. `/default-app/<type>` of the bridge answers with
the app of that `kinds` entry in the catalog. Admins set extra env vars per app (assistant needs `DEEPSEEK_API_KEY`) on
the Apps page; they are stored in the workspace and the platform env wins over them. Apps read the profile from
`GET /api/v1/profile` on the workspace with the user's access token. The workspace itself sends no mail yet.

## Develop

```bash
./develop.sh
# second terminal for frontend hot reload
npm run dev:frontend
```

`develop.sh` runs the workspace without supervisor, caddy or apps (`runtime.apply()` logs "development mode"). It starts MySQL
in the `s42-dev-mysql` container on 127.0.0.1:13306, unless `.env.sh` sets `S42_MYSQL_PORT` for another server, and keeps
the state in `.data`. The workspace runs with `node --watch`, so backend changes restart it. `./develop.sh --fresh` removes the
development database and `.data`.

`S42_DEV=1` (set by the script) makes the setup wizard done after the admin account without a domain: the dashboard is on
http://localhost:3000 with the username and password login. Frontend hot reload (`npm run dev:frontend`) proxies `/api` and
`/auth` to port 3000.

`./develop.sh --full` starts the compose stack. It detects a docker network already using 172.18.0.0/16 (the machine here
has `cloudron`) and writes `compose.local.yaml` to join it; otherwise compose creates `s42_default`. `./develop.sh --clear`
removes the compose stack, its volumes, the built `s42` image, the workspace-only dev MySQL and `.data`;
`./develop.sh --clear --full` clears first and then starts the full stack.

### Develop with the apps

The apps and the workspace from the sibling checkouts run in the compose stack, with the real supervisor, caddy and mail server:

```bash
S42_DEV_VITE_PORTS=chat:5174,calendar:5178 ./develop.sh --full
# open http://localhost and set the domain s42.localhost in the wizard, then:
docker compose cp s42:/run/s42/local-ca.crt .   # import it in the browser
```

`compose.dev.yaml` sets `S42_TLS=internal`, mounts the workspace and the app checkouts over `/opt/s42/...` and publishes the app
ports on 127.0.0.1 for the Vite dev servers. `*.localhost` resolves to loopback; if it does not, add the workspace and app
names to `/etc/hosts`.

The workspace is served from the mounted checkout: `src` changes need `docker compose exec s42 s42 restart workspace`, `frontend`
changes need `npm run build` in `frontend/`. The host checkouts need their dependencies (`npm install` in the workspace, each
app and the app's `frontend/` where it is a separate package); the app backends use the mounted checkout at runtime.
`S42_DEV_VITE_PORTS` maps app ids to Vite ports; `src/caddy.js` then sends that app host to `host.docker.internal:<port>`
instead of the app process. Only list apps whose Vite server runs.

The app Vite configs read `VITE_API_PROXY` (default http://localhost:3000) as proxy target and `VITE_HMR_CLIENT_PORT`
for the wss port. Run the Vite servers on the host:

| app id | backend | Vite | directory |
|---|---|---|---|
| chat | 4001 | 5174 | app root |
| collab | 4002 | 5175 | app root |
| cubby | 4003 | 5176 | frontend/ |
| contacts | 4004 | 5177 | frontend/ |
| calendar | 4005 | 5178 | frontend/ |
| assistant | 4006 | 5179 | frontend/ |
| mail | 4007 | 5180 | frontend/ |

```bash
cd ../chat
VITE_API_PROXY=http://127.0.0.1:4001 VITE_HMR_CLIENT_PORT=443 npm run dev -- --port 5174
```

The Vite proxy covers the app's frontend paths (`/api`, `/auth`, its WebSockets and app-specific routes). While an app is
mapped to Vite, DAV/WebDAV and other backend-only paths are served by Vite; do not map the app when testing those.

## Build

```bash
docker compose up -d --build
```

`compose.yaml` runs three containers: `mysql` (the workspace state), `s42` (this image) and `mail`, the mail server
(haraka, dovecot). The workspace tells the mail server about the domain and the mailboxes (`src/mail.js`): every user with a
username has `<username>@<domain>`, created and removed through the REST API of the mail server (`http://mail:3000`).
The mail server name is `hub.<domain>`. It reads the mail tables and settings from MySQL over the shared socket and
checks IMAP, SMTP and Sieve logins at `/verify-email` of the workspace, which it calls at `172.18.0.1:3006` (the network
gateway, where the workspace port is published). The supervisor writes its `/etc/mail` (volume `mail-config`): the tokens,
the DH parameters and the certificate of `hub.<domain>` from caddy. The mail container waits for the certificate, so it
starts once the domain is set. It reads the certificate only at start: after a renewal, `docker compose restart mail`.
The webmail app gets `CLOUDRON_EMAIL_*` and logs in with the user's access token exchanged for the mail server.

If another docker network already uses 172.18.0.0/16, attach the stack to it with an override file that sets
`networks.default` to that network as `external`. `develop.sh --full` detects it and writes `compose.local.yaml`; with
plain compose add it with `-f`:

```yaml
# compose.local.yaml
networks:
  default:
    external: true
    name: cloudron
    ipam: !reset null
```

```bash
docker compose -f compose.yaml -f compose.local.yaml up -d --build
```

The apps are built from GitLab archives of `<APP>_REF` (branch or tag, default `main`), see the Dockerfile.
`scripts/pack-local.sh` packs the sibling checkouts into `apps-local/` to build those instead.
Each app's `scripts/build.sh` builds its production tree in place. The app's Dockerfile and `scripts/build-app.sh` both
call it, so the app image and the workspace image build the app the same way; an app without that script cannot be built
here. The app's own Dockerfile stays the source of its system dependencies and versions: `scripts/dockerfile.mjs` reads
the `apt-get install` packages (installed in the final image) and the `ARG` defaults, which `build-app.sh` exports to the
script (the craft editor versions of cubby, for example). Every app keeps its `package-lock.json`; the scripts use `npm ci`.
The apps need `@cloudron/tegel` 2.7.1 or later, which reads `APP_DATA_DIR`.

To test the domain mode on one machine, run with `S42_TLS=internal docker compose up -d` and the domain `s42.localhost`: caddy issues the
certificates from its own CA, which the processes in the container trust (`/run/s42/local-ca.crt`). `*.localhost`
resolves to the machine without DNS. Browsers warn about that CA unless you import it (`docker compose cp s42:/run/s42/local-ca.crt .`).

Inside the s42 container (`docker compose exec s42 bash`): `s42 status`, `s42 logs <workspace|caddy|app id> [lines]`,
`s42 reset-domain`. The mail server logs: `docker compose logs mail`.

## Code style

- Javascript ESM
- Single quotes, semicolons
- Function declarations, not function expressions
- Remove trailing whitespace
- Vue 3 `<script setup>`; use `@cloudron/pankow` as much as possible
- 4-space indent in `src/`; 2-space indent in `frontend/`
