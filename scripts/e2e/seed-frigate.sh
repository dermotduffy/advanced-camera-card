#!/bin/bash

# Starts Frigate in an end-to-end test stack from a seed, or prints the seed's
# key:
#
#   seed-frigate.sh start <Compose project>
#   seed-frigate.sh key
#
# A seed is Frigate's saved state after it has detected the people in one loop
# of the stack's video (about 5 minutes). This script makes a seed only when
# none exists for the current Frigate image, video and configuration, or when
# `E2E_FRIGATE_RESEED` is set. Every worktree on this machine shares the seeds.

set -euo pipefail
cd "$(dirname "$0")/../.."

readonly STACK=tests/e2e/stack
readonly SEEDS="$HOME/.cache/advanced-camera-card/e2e/frigate-seeds"

# The video's events (see `tests/e2e/stack/assets/README.md`).
readonly STAIRWELL_EVENTS=10

# Tests rely on at least this many reviews.
readonly MIN_REVIEWS=5

# Prints a key that changes whenever Frigate could make a different seed.
get_key() {
  {
    grep -o 'ghcr.io/blakeblackshear/frigate:[^ ]*' "$STACK/compose.yml"
    cat "$STACK/assets/stairwell.mp4" "$STACK/frigate/config.yml" \
      "$STACK/go2rtc/go2rtc.yaml" scripts/e2e/seed-frigate.sh
  } | sha256sum | cut -c 1-16
}

# Prints how many reviews Frigate has finished.
count_reviews() {
  "${COMPOSE[@]}" exec -T frigate \
    curl -fsS 'http://localhost:5000/api/review?cameras=stairwell&after=1&limit=100' |
    node -e '
      const reviews = JSON.parse(require("fs").readFileSync(0, "utf8"));
      console.log(reviews.filter((review) => review.end_time !== null).length);
    '
}

# Saves a new seed to `$1`.
make_seed() {
  local SEED="$1"

  echo "Making a Frigate seed..."
  "${COMPOSE[@]}" up --detach --wait frigate

  # Turn on Frigate's detection to build the seed, which its config keeps off
  # for test runs.
  "${COMPOSE[@]}" exec -T mqtt mosquitto_pub -t frigate/stairwell/detect/set -m ON

  # Allow the seed 7 minutes to run: One loop of the video (4:59), Frigate's
  # 10 second review cutoff, and a margin.
  local DEADLINE=$((SECONDS + 7 * 60))
  local REVIEWS=0

  while ((SECONDS < DEADLINE)); do
    REVIEWS="$(count_reviews)"
    if ((REVIEWS >= STAIRWELL_EVENTS)); then
      break
    fi
    sleep 10
  done

  if ((REVIEWS < MIN_REVIEWS)); then
    echo "Frigate made $REVIEWS reviews, but the tests need $MIN_REVIEWS." >&2
    exit 1
  fi
  echo "Frigate made $REVIEWS reviews."

  # Frigate writes everything out when it stops.
  "${COMPOSE[@]}" stop frigate

  mkdir -p "$SEEDS"
  "${COMPOSE[@]}" run --rm --no-deps -T --entrypoint tar frigate \
    -C /media/frigate -cf - . >"$SEED.partial"
  mv "$SEED.partial" "$SEED"
}

start() {
  local SEED
  SEED="$SEEDS/$(get_key).tar"
  if [[ ! -f "$SEED" || -n "${E2E_FRIGATE_RESEED:-}" ]]; then
    make_seed "$SEED"
  fi

  "${COMPOSE[@]}" run --rm --no-deps -T --entrypoint tar frigate \
    -C /media/frigate -xf - <"$SEED"
  "${COMPOSE[@]}" up --detach --wait frigate
}

usage() {
  echo "Usage: $0 start <Compose project> | key" >&2
  exit 1
}

case "${1:-}" in
  start)
    if [[ -z "${2:-}" ]]; then
      usage
    fi
    readonly COMPOSE=(
      docker compose --file "$STACK/compose.yml" --project-name "$2"
      --progress quiet
    )
    start
    ;;
  key)
    get_key
    ;;
  *)
    usage
    ;;
esac
