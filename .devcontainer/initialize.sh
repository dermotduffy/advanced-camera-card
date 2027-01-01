#!/bin/bash

# Prepares the dev container's sandbox on the host, before VS Code starts it,
# and writes the variables that `compose.yml` reads to `.env`.

set -euo pipefail
cd "$(dirname "$0")/.."

# Docker refuses to start Home Assistant without the card's build folder, which
# `yarn start` fills.
mkdir -p dist

# Frigate seeds made in the dev container live on the host, so they survive a
# rebuild and are shared with test runs on the host.
readonly E2E_CACHE="$HOME/.cache/advanced-camera-card/e2e"
mkdir -p "$E2E_CACHE"

cat >.devcontainer/.env <<EOF
COMPOSE_PROJECT_NAME=$(sandbox/project-name.sh dev)
WORKSPACE=$PWD
GIT_COMMON_DIR=$(git rev-parse --path-format=absolute --git-common-dir)
E2E_CACHE=$E2E_CACHE
PLAYWRIGHT_VERSION=$(sed -n 's/^ *"playwright": "\(.*\)",$/\1/p' package.json)
TZ=$(sandbox/get-time-zone.sh)
EOF
