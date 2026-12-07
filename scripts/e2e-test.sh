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
worktree="$(basename "$PWD")"
worktree="${worktree,,}"
readonly PROJECT="acc-e2e-test-${worktree//[^a-z0-9_-]/-}"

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
  local images
  mapfile -t images < <("${COMPOSE[@]}" config --images)
  if ! docker image inspect "${images[@]}" >/dev/null 2>&1; then
    "${COMPOSE[@]}" pull --policy missing --ignore-buildable
    "${COMPOSE[@]}" build
  fi

  # Removing the stack when the run ends, even on Ctrl-C. A new stack adds only
  # seconds to the next run.
  trap down EXIT
  "${COMPOSE[@]}" --progress quiet up --detach home-assistant go2rtc

  local status=0

  # The host user, not root, should own the test output in the repository.
  "${COMPOSE[@]}" --progress quiet run --rm --user "$(id -u):$(id -g)" runner \
    node_modules/.bin/playwright test --config playwright.e2e.config.ts "$@" ||
    status=$?

  generate_report
  return "$status"
}

# Writes the last run's report to `.playwright/e2e-test-report.html`.
generate_report() {
  local results=.playwright/results/allure-results
  local output=.playwright/results/allure-report

  # Allure fails if Playwright never ran and so never created the results.
  if [[ ! -d "$results" ]]; then
    return 0
  fi
  node_modules/.bin/allure generate "$results" --output "$output"

  # Rename Allure's `index.html`, because GitHub names an unarchived artifact
  # after its file.
  mv "$output/index.html" .playwright/e2e-test-report.html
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
