# hub

User dashboard for Cloudron: Node backend (`src/`) and Vue 3 UI (`frontend/`). It lists the apps and external links the signed-in user can open, and it shows their profile.

Sibling s42 apps live in `../`. Shared Vue UI is `@cloudron/pankow` (source: `../../utils/pankow`). Shared Node helpers (Express app, OIDC, sessions) are `@cloudron/tegel` (source: `../../utils/tegel`). Platform code is `../../platform`. The profile and app-list API live in `../../platform/box`.

Reuse patterns from sibling s42 apps instead of inventing new ones. Prefer pankow components and tegel APIs whenever they exist.

## Architecture

Hub is an installed `io.cloudron.*` app. On a workspace that is not activated yet, the first page is the setup form. `GET /api/setup` and `POST /api/setup` are unauthenticated and call `GET /api/v1/provision/status` and `POST /api/v1/provision/workspace`. The form collects the admin account and the apps to install. The setup response includes a one-time login token. When installation finishes, the page opens `/auth/login` with that token so the IdP signs the admin in without asking for the password again.

After login, the browser holds only the hub session cookie. The server exchanges the user's access token for a dashboard JWT with scope `profile apps admin` (`tegel.tokenForUser(user, 'dashboard', { scope: 'profile apps admin' })`) and calls `CLOUDRON_API_ORIGIN`:

- `GET /api/v1/profile` and the profile updates
- `GET /api/v1/apps` and `GET /api/v1/applinks`
- admin routes, when the signed-in user is an admin

The box drops `admin` unless the caller is this app and the user is an admin. The app list stays the normal-user field set. Profile actions that the exchanged token cannot perform open the Cloudron dashboard (`dashboardUrl`).

The admin settings pages (`/#/settings/...`, ported from the old s42 dashboard) use the models in `frontend/src/models/`. They call `/api/v1/*` on the hub itself, and `cloudron.proxy()` forwards those requests to the same path on `CLOUDRON_API_ORIGIN` with the dashboard JWT. The box checks the scope and role on each route. Log links open `logs.html` on the dashboard.

## Develop

Create an OpenID client on a Cloudron. Redirect URI is `http://localhost:3000/auth/callback`. The client needs a secret, because token exchange rejects public clients. `./develop.sh` writes a `.env.sh` template if missing. Fill it in, then:

```bash
./develop.sh
```

Frontend hot reload in a second terminal:

```bash
cd frontend/
npm run dev
```

## Test

Charlie lifecycle tests live in `test/test.js`. CI runs `charlie run test.js` from `test/`. There is no `npm test` script.

## Shared libraries

- **Pankow** — Vue 3 components (`LoginView`, `Button`, `TextInput`, `ImagePicker`, `Menu`, …). Import from `@cloudron/pankow`. Do not add a parallel UI kit.
- **Tegel** — `createExpressApp()`, `oidcRedirectToLoginProvider`, `oidcCallback`, `logout`, `requireAuth`, `tokenForUser`, `HttpError`.

## Code style

- Javascript ESM
- Single quotes, semicolons
- Function declarations, not function expressions
- Functional patterns where possible
- Remove trailing whitespace
- Vue 3 `<script setup>`; use `@cloudron/pankow` as much as possible
- Backend: tegel for the Express app, OIDC, and sessions
- 4-space indent in `src/`; 2-space indent in `frontend/`
