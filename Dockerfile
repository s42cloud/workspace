# s42 workspace in one container: the workspace (dashboard, setup wizard, OpenID provider), the apps and caddy.
#
#   docker compose up -d --build    (with MySQL and the mail server, see compose.yaml)
#
# Each app is built from a GitLab archive of its <APP>_REF, a branch or a tag. Pin tags here once the apps have them.
# scripts/build-app.sh runs the app's scripts/build.sh, the same build its own Dockerfile uses.
# scripts/pack-local.sh builds from the sibling checkouts instead (apps-local/).

ARG NODE_BASE=cloudron/node-base:24-20261021@sha256:7435d8aca138ce01cfca4cd7ec05683223b8f5d7198c9abdaaefa1b6ba14b4c6
ARG CADDY_IMAGE=caddy:2

FROM ${NODE_BASE} AS builder
COPY scripts/build-app.sh scripts/dockerfile.mjs /build/
COPY apps-local/ /build/local/

FROM builder AS app-chat
ARG CHAT_REF=main
RUN /build/build-app.sh chat "${CHAT_REF}"

FROM builder AS app-collab
ARG COLLAB_REF=main
RUN /build/build-app.sh collab "${COLLAB_REF}"

FROM builder AS app-cubby
ARG CUBBY_REF=main
RUN /build/build-app.sh cubby "${CUBBY_REF}"

FROM builder AS app-contacts
ARG CONTACTS_REF=main
RUN /build/build-app.sh contacts "${CONTACTS_REF}"

FROM builder AS app-calendar
ARG CALENDAR_REF=main
RUN /build/build-app.sh calendar "${CALENDAR_REF}"

FROM builder AS app-assistant
ARG ASSISTANT_REF=master
RUN /build/build-app.sh assistant "${ASSISTANT_REF}"

FROM builder AS app-mail
ARG MAIL_REF=master
RUN /build/build-app.sh mail "${MAIL_REF}"

FROM ${NODE_BASE} AS workspace
WORKDIR /opt/s42/workspace
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm ci --no-audit --no-fund
COPY frontend ./frontend
RUN cd frontend && npm run build && rm -rf node_modules
COPY src ./src

FROM ${CADDY_IMAGE} AS caddy

FROM ${NODE_BASE}

# the system packages each app's own Dockerfile installs (scripts/dockerfile.mjs), plus tini as init and libcap for
# the caddy port capability
COPY --from=app-chat /opt/s42/apps/chat/.s42-packages /tmp/s42-packages/chat
COPY --from=app-collab /opt/s42/apps/collab/.s42-packages /tmp/s42-packages/collab
COPY --from=app-cubby /opt/s42/apps/cubby/.s42-packages /tmp/s42-packages/cubby
COPY --from=app-contacts /opt/s42/apps/contacts/.s42-packages /tmp/s42-packages/contacts
COPY --from=app-calendar /opt/s42/apps/calendar/.s42-packages /tmp/s42-packages/calendar
COPY --from=app-assistant /opt/s42/apps/assistant/.s42-packages /tmp/s42-packages/assistant
COPY --from=app-mail /opt/s42/apps/mail/.s42-packages /tmp/s42-packages/mail
RUN apt-get update && \
    apt-get install -y tini libcap2-bin $(sort -u /tmp/s42-packages/* | tr '\n' ' ') && \
    rm -rf /var/cache/apt /var/lib/apt/lists /tmp/s42-packages

COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
RUN setcap cap_net_bind_service=+ep /usr/bin/caddy

# one system user per process. fixed ids keep the ownership of /data stable across image updates
RUN set -e; uid=2000; \
    for name in workspace caddy chat collab cubby contacts calendar assistant mail; do \
        useradd --system --uid "${uid}" --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "s42-${name}"; \
        uid=$((uid + 1)); \
    done

COPY --from=app-chat /opt/s42/apps/chat /opt/s42/apps/chat
COPY --from=app-collab /opt/s42/apps/collab /opt/s42/apps/collab
COPY --from=app-cubby /opt/s42/apps/cubby /opt/s42/apps/cubby
COPY --from=app-contacts /opt/s42/apps/contacts /opt/s42/apps/contacts
COPY --from=app-calendar /opt/s42/apps/calendar /opt/s42/apps/calendar
COPY --from=app-assistant /opt/s42/apps/assistant /opt/s42/apps/assistant
COPY --from=app-mail /opt/s42/apps/mail /opt/s42/apps/mail
COPY --from=workspace /opt/s42/workspace /opt/s42/workspace

COPY scripts/s42 /usr/local/bin/s42

ENV NODE_ENV=production
EXPOSE 80 443
VOLUME /data

ENTRYPOINT [ "/usr/bin/tini", "--" ]
CMD [ "node", "/opt/s42/workspace/src/supervisor.js" ]
