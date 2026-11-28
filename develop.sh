#!/bin/bash

set -eu

cd "$(dirname "$0")"

HELP_MESSAGE="
This script runs the workspace locally.

 Options:
   --full          Start the full stack (workspace, apps, mail)
   --clear         Clear the local stack (volumes, built image, dev data)
   --fresh         Start fresh. Empty database and .data (workspace only)
   --help          Show this message
"

full="false"
clear="false"
fresh="false"

args=$(getopt -o "" -l "help,fresh,full,clear" -n "$0" -- "$@")
eval set -- "${args}"

while true; do
    case "$1" in
    --help) echo -e "${HELP_MESSAGE}"; exit 0;;
    --full) full="true"; shift;;
    --clear) clear="true"; shift;;
    --fresh) fresh="true"; shift;;
    --) break;;
    *) echo "Unknown option $1"; exit 1;;
    esac
done

if [[ -f .env.sh ]]; then
    echo "=> Using .env.sh"
    source .env.sh
fi

export S42_DATA_DIR="${S42_DATA_DIR:-$PWD/.data}"

# compose.local.yaml is the machine-specific network override (see AGENTS.md)
compose_files=(-f compose.yaml -f compose.dev.yaml)
if [[ -f compose.local.yaml ]]; then
    compose_files+=(-f compose.local.yaml)
fi

require_docker() {
    command -v docker >/dev/null 2>&1 || { echo "error: docker is required" >&2; exit 1; }
    docker info >/dev/null 2>&1 || { echo "error: the Docker daemon is not running" >&2; exit 1; }
}

ensure_workspace_deps() {
    if [[ ! -d node_modules || ! -f node_modules/.package-lock.json || package-lock.json -nt node_modules/.package-lock.json ]]; then
        echo "=> Installing workspace dependencies"
        npm install --no-audit --no-fund
    fi

    if [[ ! -d frontend/node_modules || ! -f frontend/node_modules/.package-lock.json || frontend/package-lock.json -nt frontend/node_modules/.package-lock.json ]]; then
        echo "=> Installing frontend dependencies"
        (cd frontend && npm install --no-audit --no-fund)
    fi

    if [[ ! -f frontend/dist/index.html ]]; then
        echo "=> Building frontend"
        (cd frontend && npm run build)
    fi
}

clear_stack() {
    require_docker

    echo "=> Removing the full stack and its volumes"
    docker compose "${compose_files[@]}" down -v --remove-orphans

    echo "=> Removing the built workspace image"
    docker image rm -f s42:latest >/dev/null 2>&1 || true

    echo "=> Removing the workspace-only development database and data"
    docker rm -fv s42-dev-mysql >/dev/null 2>&1 || true
    rm -rf "${S42_DATA_DIR}"
    rm -f local-ca.crt
    echo "=> The next full start creates a new CA; import it again"
}

if [[ "${clear}" == "true" ]]; then
    clear_stack
    if [[ "${full}" != "true" ]]; then
        echo "=> Cleared. Start with ./develop.sh or ./develop.sh --full"
        exit 0
    fi
fi

if [[ "${full}" == "true" ]]; then
    require_docker
    ensure_workspace_deps

    for app in chat collab cubby contacts calendar assistant mail; do
        [[ -d "../${app}/node_modules" ]] || echo "warning: ../${app}/node_modules is missing (npm install there to run it)" >&2
    done

    echo "=> Starting the full stack"
    docker compose "${compose_files[@]}" up -d --build
    echo ""
    echo "┌────────────────────────────────────────────────────────────┐"
    echo "│ Setup: http://localhost                                    │"
    echo "│ Workspace: https://hub.s42.localhost                       │"
    echo "│ Domain: s42.localhost                                      │"
    echo "│ CA: docker compose ${compose_files[*]} cp s42:/run/s42/local-ca.crt ."
    echo "└────────────────────────────────────────────────────────────┘"
    if [[ -n "${S42_DEV_VITE_PORTS:-}" ]]; then
        echo "=> App Vite ports: ${S42_DEV_VITE_PORTS}"
    fi
    docker compose "${compose_files[@]}" ps
    exit 0
fi

# hub only from here

# local state and the development marker. without a supervisor there is no domain, see workspace.getSetupStep()
export S42_DEV="${S42_DEV:-1}"

managed_mysql="false"
if [[ -z "${S42_MYSQL_PORT:-}" ]]; then
    managed_mysql="true"
    export S42_MYSQL_PORT=13306
fi

if [[ "${fresh}" == "true" ]]; then
    if [[ "${managed_mysql}" == "true" ]]; then
        echo "=> Removing the development database"
        docker rm -fv s42-dev-mysql >/dev/null 2>&1 || true
    else
        echo "=> Not removing the external database at ${S42_MYSQL_HOST:-127.0.0.1}:${S42_MYSQL_PORT}"
    fi

    echo "=> Removing ${S42_DATA_DIR}"
    rm -rf "${S42_DATA_DIR}"
fi

if [[ "${managed_mysql}" == "true" ]]; then
    require_docker

    if ! docker inspect s42-dev-mysql >/dev/null 2>&1; then
        echo "=> Creating the MySQL container on 127.0.0.1:13306"
        docker run -d --name s42-dev-mysql -e MYSQL_ROOT_PASSWORD=password -p 127.0.0.1:13306:3306 mysql:8.0 >/dev/null
    elif [[ "$(docker inspect -f '{{.State.Running}}' s42-dev-mysql)" != "true" ]]; then
        echo "=> Starting the MySQL container on 127.0.0.1:13306"
        docker start s42-dev-mysql >/dev/null
    fi

    echo "=> Waiting for MySQL"
    mysql_ready="false"
    for attempt in $(seq 1 60); do
        if docker exec s42-dev-mysql mysqladmin ping -h 127.0.0.1 -uroot -ppassword --silent >/dev/null 2>&1; then
            mysql_ready="true"
            break
        fi
        sleep 1
    done
    if [[ "${mysql_ready}" != "true" ]]; then
        echo "error: MySQL did not start, see: docker logs s42-dev-mysql" >&2
        exit 1
    fi
fi

echo "=> Using MySQL on ${S42_MYSQL_HOST:-127.0.0.1}:${S42_MYSQL_PORT}"
echo "=> State directory: ${S42_DATA_DIR}"

ensure_workspace_deps

echo ""
echo "┌────────────────────────────────────────────────────────────┐"
echo "│ Workspace: http://localhost:3000                           │"
echo "│                                                            │"
echo "│ Frontend hot reload in a second terminal:                  │"
echo "│ > npm run dev:frontend                                     │"
echo "└────────────────────────────────────────────────────────────┘"
echo ""

echo "=> Start workspace"
exec node --watch src/server.js
