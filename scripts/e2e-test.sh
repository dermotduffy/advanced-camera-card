#!/bin/bash

# Runs the end-to-end tests, or removes a stack that was left behind:
#
#   e2e-test.sh run [Playwright arguments]
#   e2e-test.sh down

set -euo pipefail
cd "$(dirname "$0")/.."

# Each worktree gets its own stack, so a run in one worktree can't replace the
# containers of a run in another. Docker accepts only lowercase letters, digits,
# dashes and underscores in the name.
WORKTREE="$(basename "$PWD")"
WORKTREE="${WORKTREE,,}"
readonly PROJECT="acc-e2e-test-${WORKTREE//[^a-z0-9_-]/-}"

# Playwright only runs browsers built for its own version, so the runner image
# starts from Playwright's image of the installed version.
PLAYWRIGHT_VERSION="$(node -p "require('./node_modules/playwright/package.json').version")"
export PLAYWRIGHT_VERSION

readonly COMPOSE=(
  docker compose --file tests/e2e/stack/compose.yml --project-name "$PROJECT"
  --profile runner
)

run() {
  if [[ ! -f dist/advanced-camera-card.js ]]; then
    echo "No build to test. Run 'yarn start' or 'yarn run build' first." >&2
    exit 1
  fi

  # The quiet commands below would otherwise download/build missing images
  # without showing progress.
  local IMAGES
  mapfile -t IMAGES < <("${COMPOSE[@]}" config --images)
  if ! docker image inspect "${IMAGES[@]}" >/dev/null 2>&1; then
    "${COMPOSE[@]}" pull --policy missing --ignore-buildable
    "${COMPOSE[@]}" build
  fi

  # Removing the stack when the run ends, even on Ctrl-C. A new stack adds only
  # seconds to the next run.
  trap down EXIT

  scripts/e2e/seed-frigate.sh start "$PROJECT"
  "${COMPOSE[@]}" --progress quiet up --detach home-assistant

  local STATUS=0

  # The host user, not root, should own the test output in the repository.
  "${COMPOSE[@]}" --progress quiet run --rm --user "$(id -u):$(id -g)" runner \
    node_modules/.bin/playwright test --config playwright.e2e.config.ts "$@" ||
    STATUS=$?

  generate_report
  return "$STATUS"
}

# Writes the last run's report to `.playwright/e2e-test-report.html`.
generate_report() {
  local RESULTS=.playwright/results/allure-results
  local OUTPUT=.playwright/results/allure-report

  # Allure fails if Playwright never ran and so never created the results.
  if [[ ! -d "$RESULTS" ]]; then
    return 0
  fi
  node_modules/.bin/allure generate "$RESULTS" --output "$OUTPUT"

  # Rename Allure's `index.html`, because GitHub names an unarchived artifact
  # after its file.
  mv "$OUTPUT/index.html" .playwright/e2e-test-report.html

  # Remove the Allure JSON summaries.
  rm -r "$OUTPUT"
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
