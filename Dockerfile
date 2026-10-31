FROM cloudron/node-base:24-20261021@sha256:7435d8aca138ce01cfca4cd7ec05683223b8f5d7198c9abdaaefa1b6ba14b4c6

RUN mkdir -p /app/code
WORKDIR /app/code

COPY . /app/code/

WORKDIR /app/code/frontend
RUN npm i && npm run build

WORKDIR /app/code
RUN npm i

COPY start.sh /app/pkg/start.sh

CMD [ "/app/pkg/start.sh" ]
