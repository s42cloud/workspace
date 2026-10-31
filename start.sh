#!/bin/bash

set -eu

echo "==> Ensuring data directory exists"
mkdir -p /app/data

echo "==> Changing ownership"
chown -R cloudron:cloudron /app/data

echo "==> Starting hub"
exec gosu cloudron:cloudron node /app/code/src/server.js
