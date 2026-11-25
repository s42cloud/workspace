# hub

The s42 workspace in one container: the hub (dashboard, setup wizard, admin settings), the OpenID provider that is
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
| hub (`src/server.js`) | s42-hub | 3000 hub, 3001 OpenID, 3002 SCIM, 3100+ app bridges | owns all state, in MySQL (`S42_MYSQL_HOST`, `S42_MYSQL_PORT`, `S42_MYSQL_PASSWORD`) |
| apps | s42-<id> | 4001-4007 | `/data/apps/<id>` as `APP_DATA_DIR`, code in `/opt/s42/apps/<id>` |

The hub owns the configuration and sends it to the supervisor (`src/runtime.js`, `PUT /config`) at startup and when the
domain or the enabled apps change. The supervisor keeps no state.

Setup: without a domain caddy serves the hub on port 80 for any host. The wizard creates the owner (who is signed in by
password then), then asks for the domain and the wildcard A record. Setting the domain gets certificates for
`hub.<domain>` and `<subdomain>.<domain>` of every enabled app, starts the apps and moves the hub to `https://hub.<domain>`;
the wizard hands over with a one-time login token (`/auth/first-login#<token>`). The IP keeps answering only
`/api/config`, `/api/setup*` and redirects everything else. `s42 reset-domain` inside the container goes back to IP mode.

Login: with a domain the hub signs in through its own provider (`src/hubauth.js`, client `hub`), which is also the SSO
session for the apps. Without a domain `POST /api/auth/login` checks the password directly.

App integration (`src/catalog.js`, `src/runtime.js`): each app gets the env the Cloudron addons would set
(`CLOUDRON_OIDC_*`, `CLOUDRON_SCIM_*`, `CLOUDRON_APP_BRIDGE_ORIGIN`, `CLOUDRON_APP_ORIGIN`, ...) plus `PORT` and
`APP_DATA_DIR`. The app bridge identifies the calling app by the port it connects to (`src/appbridge.js`). The apps
reach `https://hub.<domain>` through `/etc/hosts` entries to 127.0.0.1. `/default-app/<type>` of the bridge answers with
the app of that `kinds` entry in the catalog. Admins set extra env vars per app (assistant needs `DEEPSEEK_API_KEY`) on
the Apps page; they are stored in the hub and the platform env wins over them. Apps read the profile from
`GET /api/v1/profile` on the hub with the user's access token. There is no outgoing mail yet.

## Develop

```bash
docker run -d --name s42-dev-mysql -e MYSQL_ROOT_PASSWORD=password -p 127.0.0.1:13306:3306 mysql:8.0
npm install
cd frontend && npm install && npm run build && cd ..
S42_DATA_DIR=./.data S42_MYSQL_PORT=13306 node src/server.js
```

This runs the hub without supervisor, caddy or apps (`runtime.apply()` logs "development mode"). Frontend hot reload:
`cd frontend && npm run dev` (proxies `/api` and `/auth` to port 3000).

## Build

```bash
docker build -t s42 .
docker run -d --name s42 -p 80:80 -p 443:443 -v s42-data:/data s42
```

The apps are built from GitLab archives of `<APP>_REF` (branch or tag, default `main`), see the Dockerfile.
`scripts/pack-local.sh` packs the sibling checkouts into `apps-local/` to build those instead.
Each app's own Dockerfile stays the source of its system dependencies: `scripts/dockerfile.mjs` reads the
`apt-get install` packages of every app (installed in the final image) and the `ARG` defaults, which give the versions
of the craft editors (gridcraft, wordcraft, deckcraft) that `scripts/build-app.sh` downloads into cubby's frontend.
Other steps of an app Dockerfile (custom RUN commands) are not picked up and need a case in `build-app.sh`.
The apps need `@cloudron/tegel` 2.7.1 or later, which reads `APP_DATA_DIR`.

To test the domain mode on one machine, run with `-e S42_TLS=internal` and the domain `s42.localhost`: caddy issues the
certificates from its own CA, which the processes in the container trust (`/run/s42/local-ca.crt`). `*.localhost`
resolves to the machine without DNS. Browsers warn about that CA unless you import it (`docker cp s42:/run/s42/local-ca.crt .`).

Inside the container: `s42 status`, `s42 logs <hub|caddy|app id> [lines]`, `s42 reset-domain`.

## Code style

- Javascript ESM
- Single quotes, semicolons
- Function declarations, not function expressions
- Remove trailing whitespace
- Vue 3 `<script setup>`; use `@cloudron/pankow` as much as possible
- 4-space indent in `src/`; 2-space indent in `frontend/`
