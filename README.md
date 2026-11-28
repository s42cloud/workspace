# s42

s42 is a self-hosted workspace in one place: chat, documents, files, contacts, calendar, mail and an AI assistant, with one login for everything.

s42 is early software (0.x). Try it out, keep backups, and do not trust it with important data yet.

## What you get

* **Workspace**: a dashboard for all apps, with search and drag-and-drop ordering.
* **Chat**: real-time chat with channels and direct messages.
* **Collab**: collaborative rich-text documents, edited together in real time.
* **Drive**: files with viewers and WebDAV access.
* **Contacts and Calendar**: with CardDAV and CalDAV for native clients.
* **Mail**: a mail server and webmail, with every user getting `<username>@<domain>`.
* **Assistant**: an AI assistant that can read and change data across the other apps (needs an AI API key).
* **One account**: the workspace signs users in to every app and manages app passwords.

## Requirements

* A Linux server with Docker Compose.
* A domain with a wildcard `A` record pointing at the server: `*.example.com`. The setup wizard checks `hub.<domain>` and the subdomain of every app.
* Ports 80 and 443 free and reachable from the internet, so caddy can get Let's Encrypt certificates.
* For mail, ports 25, 587, 465, 993, 995 and 4190 reachable as well.

## Install

```bash
git clone https://github.com/s42cloud/workspace.git
cd workspace
docker compose up -d --build
```

The first build downloads the app sources and builds every app, so it takes a while. When it is done, open `http://<server-ip>/` in a browser and follow the setup wizard:

1. Create the admin account.
2. Enter the domain and create the wildcard DNS record shown by the wizard.
3. Wait for the certificates. The wizard then takes you to `https://hub.<domain>` and signs you in.

## Update

```bash
cd workspace
git pull
docker compose up -d --build
```

Compose rebuilds the image and recreates the containers that changed. Your data stays in the Docker volumes (`s42-data`, `mysql-data`, `mail-data` and `mail-config`); back them up before updating. Never run `docker compose down -v`, which deletes the volumes.

## Day-to-day

```bash
docker compose ps                     # container state
docker compose logs -f s42            # workspace logs
docker compose exec s42 s42 status    # processes inside the container
docker compose exec s42 s42 logs workspace  # workspace logs
docker compose restart s42            # restart the workspace
```

To go back to IP mode (for example to change the domain), run `docker compose exec s42 s42 reset-domain`. The workspace is then reachable on `http://<server-ip>` again and the apps are stopped until a domain is set.

## Development

```bash
# workspace only: http://localhost:3000, hot reload http://localhost:5173
./develop.sh
npm run dev:frontend   # second terminal

# full stack: https://hub.s42.localhost
# once: npm install in each ../<app> checkout
S42_DEV_VITE_PORTS=chat:5174 docker compose -f compose.yaml -f compose.dev.yaml up -d --build
# network pool taken: add -f compose.local.yaml (develop.sh writes it)
# shorthand (handles the network):
S42_DEV_VITE_PORTS=chat:5174 ./develop.sh --full
# open http://localhost, set domain s42.localhost in the wizard
docker compose cp s42:/run/s42/local-ca.crt .   # import it in the browser

# clear the local stack (compose volumes, built image, dev data)
./develop.sh --clear
./develop.sh --clear --full

# no /etc/hosts needed for *.localhost; if yours does not resolve:
# 127.0.0.1 hub.s42.localhost chat.s42.localhost collab.s42.localhost drive.s42.localhost contacts.s42.localhost calendar.s42.localhost assistant.s42.localhost mail.s42.localhost

# app frontend hot reload: chat (backend 4001)
cd ../chat
VITE_API_PROXY=http://127.0.0.1:4001 VITE_HMR_CLIENT_PORT=443 npm run dev -- --port 5174

# cubby 4003/5176, contacts 4004/5177, calendar 4005/5178, assistant 4006/5179, mail 4007/5180
# chat/collab run Vite in the app dir; cubby/contacts/calendar/assistant/mail in frontend/

# backend changes
docker compose exec s42 s42 restart workspace
docker compose exec s42 s42 restart chat
```

`S42_DEV_VITE_PORTS` only selects which app frontends get Vite hot reload; apps not listed serve their built frontend through their own backend. Every app backend runs from the sibling checkout mounted at `/opt/s42/apps/<id>` (the copy built into the image is hidden by the mount), so backend edits are visible in the container immediately. The process does not watch files, so restart the app (`docker compose exec s42 s42 restart chat`) to activate them. Ordinary backend changes need no image rebuild; run `npm install` in the checkout after adding a dependency, and rebuild the image only for new system packages.

## Backups

All state lives in the volumes listed above. Stop the stack with `docker compose stop`, back up the volumes (or dump the MySQL database), then start it again with `docker compose start`.

## License

s42 is licensed under the GNU Affero General Public License v3.0 or later, see [LICENSE](LICENSE).
