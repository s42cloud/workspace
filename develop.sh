#!/bin/bash

set -eu

cd "$(dirname "$0")"

HELP_MESSAGE="
This script runs the workspace locally.

 Options:
   --fresh         Start fresh. Empty database and .data
   --help          Show this message
"

fresh="false"

args=$(getopt -o "" -l "help,fresh" -n "$0" -- "$@")
eval set -- "${args}"

while true; do
    case "$1" in
    --help) echo -e "${HELP_MESSAGE}"; exit 0;;
    --fresh) fresh="true"; shift;;
    --) break;;
    *) echo "Unknown option $1"; exit 1;;
    esac
done

if [[ -f .env.sh ]]; then
    echo "=> Using .env.sh"
    source .env.sh
fi

# local state and the development marker. without a supervisor there is no domain, see workspace.getSetupStep()
export S42_DATA_DIR="${S42_DATA_DIR:-$PWD/.data}"
export S42_DEV="${S42_DEV:-1}"

managed_mysql="false"
if [[ -z "${S42_MYSQL_PORT:-}" ]]; then
    managed_mysql="true"
    export S42_MYSQL_PORT=13306
fi

if [[ "${fresh}" == "true" ]]; then
    if [[ "${managed_mysql}" == "true" ]]; then
        echo "=> Removing the development database"
        docker rm -f s42-dev-mysql >/dev/null 2>&1 || true
    else
        echo "=> Not removing the external database at ${S42_MYSQL_HOST:-127.0.0.1}:${S42_MYSQL_PORT}"
    fi

    echo "=> Removing ${S42_DATA_DIR}"
    rm -rf "${S42_DATA_DIR}"
fi

if [[ "${managed_mysql}" == "true" ]]; then
    command -v docker >/dev/null 2>&1 || { echo "error: docker is required for the development MySQL (set S42_MYSQL_PORT in .env.sh to use another one)" >&2; exit 1; }
    docker info >/dev/null 2>&1 || { echo "error: the Docker daemon is not running" >&2; exit 1; }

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
