#!/bin/bash

# Builds one app of the catalog (src/catalog.js) into /opt/s42/apps/<id>. Used by the Dockerfile.
#   build-app.sh <id> <git ref> [tegel git ref]
# The source is apps-local/<id>.tar.gz from the build context if it exists (scripts/pack-local.sh),
# otherwise the GitLab archive of <ref>, which can be a branch or a tag.
# A non-empty tegel ref replaces the @cloudron/tegel the app installed from npm with that ref (until a release has it).

set -eu

readonly id="$1"
readonly ref="$2"
readonly tegel_ref="${3:-}"
readonly gitlab="${GITLAB_ORIGIN:-https://git.cloudron.io}"
readonly dest="/opt/s42/apps/${id}"

fetch() { # <project path> <ref> <output>
    local name; name="$(basename "$1")"
    local url="${gitlab}/$1/-/archive/$2/${name}-$2.tar.gz"
    echo "==> Downloading ${url}"
    curl --fail --silent --show-error --location -o "$3" "${url}"
}

mkdir -p "${dest}"
if [[ -f "/build/local/${id}.tar.gz" ]]; then
    echo "==> Using local source apps-local/${id}.tar.gz"
    tar -xzf "/build/local/${id}.tar.gz" -C "${dest}" --strip-components=1
else
    fetch "s42/${id}" "${ref}" /tmp/app.tar.gz
    tar -xzf /tmp/app.tar.gz -C "${dest}" --strip-components=1
    rm /tmp/app.tar.gz
fi

cd "${dest}"

npm_install() { # [--omit=dev]
    if [[ -f package-lock.json ]]; then npm ci --no-audit --no-fund "$@"; else npm install --no-audit --no-fund "$@"; fi
}

echo "==> Building ${id}"
case "${id}" in
    chat|collab)
        npm_install
        npm run build
        npm prune --omit=dev --no-audit --no-fund
        ;;
    cubby)
        npm_install --omit=dev
        (cd frontend && npm_install && NODE_OPTIONS="--max-old-space-size=4096" npm run build)
        rm -rf frontend/node_modules
        ;;
    contacts|calendar)
        (cd frontend && npm_install && npm run build)
        rm -rf frontend/node_modules
        npm_install --omit=dev
        ;;
    *)
        echo "unknown app ${id}"
        exit 1
        ;;
esac

if [[ -n "${tegel_ref}" && -d node_modules/@cloudron/tegel ]]; then
    echo "==> Replacing @cloudron/tegel with ${tegel_ref}"
    if [[ -f /build/local/tegel.tar.gz ]]; then cp /build/local/tegel.tar.gz /tmp/tegel.tar.gz; else fetch utils/tegel "${tegel_ref}" /tmp/tegel.tar.gz; fi
    mkdir -p /tmp/tegel && tar -xzf /tmp/tegel.tar.gz -C /tmp/tegel --strip-components=1
    rm -rf node_modules/@cloudron/tegel/src && cp -r /tmp/tegel/index.js /tmp/tegel/src node_modules/@cloudron/tegel/
    rm -rf /tmp/tegel /tmp/tegel.tar.gz
fi

rm -rf .git test tests screenshots
echo "==> Built ${id}"
