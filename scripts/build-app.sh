#!/bin/bash

# Builds one app of the catalog (src/catalog.js) into /opt/s42/apps/<id>. Used by the Dockerfile.
#   build-app.sh <id> <git ref>
# The source is apps-local/<id>.tar.gz from the build context if it exists (scripts/pack-local.sh),
# otherwise the GitLab archive of <ref>, which can be a branch or a tag.
# The app's scripts/build.sh builds the production tree in place. The app's Dockerfile calls the same script, so the app
# image and this workspace image build the app the same way. The Dockerfile stays the source of the apt packages (written
# to .s42-packages for the final image) and of the ARG defaults (versions) that the script reads.

set -eu

readonly id="$1"
readonly ref="$2"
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

if [[ ! -f Dockerfile ]]; then
    echo "error: ${id} has no Dockerfile (ref ${ref})" >&2
    exit 1
fi
if [[ ! -f scripts/build.sh ]]; then
    echo "error: ${id} has no scripts/build.sh (ref ${ref})" >&2
    exit 1
fi

# the apt packages the app's Dockerfile installs. the final image installs those of all apps
node /build/dockerfile.mjs Dockerfile packages > .s42-packages

# the Dockerfile ARG defaults are the versions the app builds with. scripts/build.sh reads them from the environment,
# just like a RUN in the app's Dockerfile does
args="$(node /build/dockerfile.mjs Dockerfile args)"
while IFS= read -r arg; do
    if [[ -n "${arg}" ]]; then
        export "${arg}"
    fi
done <<< "${args}"

echo "==> Building ${id}"
bash scripts/build.sh

rm -rf .git test tests screenshots frontend/node_modules
echo "==> Built ${id}"
