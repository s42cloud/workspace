FROM cloudron/node-base:24-20261021@sha256:7435d8aca138ce01cfca4cd7ec05683223b8f5d7198c9abdaaefa1b6ba14b4c6

RUN mkdir -p /app/code
WORKDIR /app/code

# HUB_COMMIT is a reference for renovate when building from main. The pipeline always builds from the branch it is run on
# renovate: datasource=git-refs packageName=https://git.cloudron.io/s42/hub branch=main
ARG HUB_COMMIT=c9573951360dfa1827e3c4c4ee220e385276b3e5

COPY . /app/code/

WORKDIR /app/code/frontend
RUN npm i && npm run build

WORKDIR /app/code
RUN npm i

COPY start.sh /app/pkg/start.sh

CMD [ "/app/pkg/start.sh" ]
