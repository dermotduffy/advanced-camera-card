#!/bin/bash

# Runs the end-to-end tests, or removes their stack:
#
#   e2e-test.sh run [Playwright arguments]
#   e2e-test.sh down

set -euo pipefail
cd "$(dirname "$0")/.."

readonly COMPOSE=(docker compose --file tests/e2e/stack/compose.yml --profile runner)

run() {
  if [[ ! -f dist/advanced-camera-card.js ]]; then
    echo "No build to test. Run 'yarn start' or 'yarn run build' first." >&2
    exit 1
  fi

  # The quiet commands below would otherwise download missing images for
  # minutes without showing progress.
  local images
  mapfile -t images < <("${COMPOSE[@]}" config --images)
  if ! docker image inspect "${images[@]}" >/dev/null 2>&1; then
    "${COMPOSE[@]}" pull --policy missing
  fi

  "${COMPOSE[@]}" --progress quiet up --detach \
    acc-e2e-test-home-assistant acc-e2e-test-go2rtc

  # The host user, not root, should own the test output in the repository.
  "${COMPOSE[@]}" --progress quiet run --rm --user "$(id -u):$(id -g)" \
    --name acc-e2e-test-runner acc-e2e-test-runner \
    node_modules/.bin/playwright test --config playwright.e2e.config.ts "$@"
}

down() {
  "${COMPOSE[@]}" --progress quiet down --volumes --remove-orphans
}

case "${1:-}" in
  run)
    shift
    run "$@"
    ;;
  down)
    down
    ;;
  *)
    echo "Usage: $0 run [Playwright arguments] | down" >&2
    exit 1
    ;;
esac
