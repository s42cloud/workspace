#!/bin/bash

# Packs the working trees of the sibling app checkouts into apps-local/, so that
# docker build uses them instead of downloading from GitLab. Top level dot files and dirs (local dev data) are left out. Remove apps-local/*.tar.gz to build from GitLab again.
#   scripts/pack-local.sh [app ...]    default: all apps

set -eu

readonly workspace_dir="$(cd "$(dirname "$0")/.." && pwd)"
readonly s42_dir="$(cd "${workspace_dir}/.." && pwd)"
readonly out="${workspace_dir}/apps-local"

pack() { # <name> <dir>
    echo "==> Packing $2 into apps-local/$1.tar.gz"
    tar -czf "${out}/$1.tar.gz" -C "$(dirname "$2")" \
        --exclude=node_modules --exclude=.git --exclude=dist --exclude=frontend-dist --exclude=data \
        --exclude="$(basename "$2")/.[!.]*" \
        --transform "s|^$(basename "$2")|$1|" "$(basename "$2")"
}

targets=("$@")
[[ ${#targets[@]} -eq 0 ]] && targets=(chat collab cubby contacts calendar assistant mail)

for target in "${targets[@]}"; do
    pack "${target}" "${s42_dir}/${target}"
done
