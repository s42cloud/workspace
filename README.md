# s42

s42 is a self-hosted workspace in one place: chat, documents, files, contacts, calendar, mail and an AI assistant, with one login for everything.

s42 is early software (0.x). Try it out, keep backups, and do not trust it with important data yet.

## What you get

* **Hub**: a dashboard for all apps, with search and drag-and-drop ordering.
* **Chat**: real-time chat with channels and direct messages.
* **Collab**: collaborative rich-text documents, edited together in real time.
* **Drive**: files with viewers and WebDAV access.
* **Contacts and Calendar**: with CardDAV and CalDAV for native clients.
* **Mail**: a mail server and webmail, with every user getting `<username>@<domain>`.
* **Assistant**: an AI assistant that can read and change data across the other apps (needs an AI API key).
* **One account**: the hub signs users in to every app and manages app passwords.

## Requirements

* A Linux server with Docker Compose.
* A domain with a wildcard `A` record pointing at the server: `*.example.com`. The setup wizard checks `hub.<domain>` and the subdomain of every app.
* Ports 80 and 443 free and reachable from the internet, so caddy can get Let's Encrypt certificates.
* For mail, ports 25, 587, 465, 993, 995 and 4190 reachable as well.

## Install

```bash
git clone https://github.com/s42cloud/hub.git
cd hub
docker compose up -d --build
```

The first build downloads the app sources and builds every app, so it takes a while. When it is done, open `http://<server-ip>/` in a browser and follow the setup wizard:

1. Create the admin account.
2. Enter the domain and create the wildcard DNS record shown by the wizard.
3. Wait for the certificates. The wizard then takes you to `https://hub.<domain>` and signs you in.

## Update

```bash
cd hub
git pull
docker compose up -d --build
```

Compose rebuilds the image and recreates the containers that changed. Your data stays in the Docker volumes (`s42-data`, `mysql-data`, `mail-data` and `mail-config`); back them up before updating. Never run `docker compose down -v`, which deletes the volumes.

## Day-to-day

```bash
docker compose ps                     # container state
docker compose logs -f s42            # workspace logs
docker compose exec s42 s42 status    # processes inside the container
docker compose exec s42 s42 logs hub  # hub logs
docker compose restart s42            # restart the workspace
```

To go back to IP mode (for example to change the domain), run `docker compose exec s42 s42 reset-domain`. The hub is then reachable on `http://<server-ip>` again and the apps are stopped until a domain is set.

## Backups

All state lives in the volumes listed above. Stop the stack with `docker compose stop`, back up the volumes (or dump the MySQL database), then start it again with `docker compose start`.

## License

s42 is licensed under the GNU Affero General Public License v3.0 or later, see [LICENSE](LICENSE).
