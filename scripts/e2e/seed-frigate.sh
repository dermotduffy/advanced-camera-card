#!/bin/bash

# Starts Frigate in an end-to-end test sandbox from a seed, or prints the seed's
# key:
#
#   seed-frigate.sh start <Compose project>
#   seed-frigate.sh key
#
# A seed is Frigate's saved state after it has detected the people in one loop
# of the sandbox's video (about 5 minutes). This script makes a seed only when
# none exists for the current Frigate image, video and configuration, or when
# `E2E_FRIGATE_RESEED` is set. Every worktree on this machine shares the seeds.

set -euo pipefail
cd "$(dirname "$0")/../.."

readonly SANDBOX=sandbox
readonly SEEDS="$HOME/.cache/advanced-camera-card/e2e/frigate-seeds"

# The video's events (see `sandbox/assets/README.md`).
readonly STAIRWELL_EVENTS=10

# Tests rely on at least this many reviews.
readonly MIN_REVIEWS=5

# Seeds last this long, because Frigate deletes recordings older than 8 days
# (see `sandbox/frigate/config.yml`), which would break anything that relies on
# a seed's recordings, such as the end-to-end tests.
readonly SEED_DAYS=7

# Prints a key that changes whenever Frigate could make a different seed, and
# every `SEED_DAYS`.
get_key() {
  {
    # Changes the key every `SEED_DAYS`.
    echo "$(($(date +%s) / (SEED_DAYS * 24 * 60 * 60)))"
    grep -o 'ghcr.io/blakeblackshear/frigate:[^ ]*' "$SANDBOX/compose.yml"
    cat "$SANDBOX/assets/stairwell/stairwell.mp4" "$SANDBOX/frigate/config.yml" \
      "$SANDBOX/go2rtc/go2rtc.yaml" scripts/e2e/seed-frigate.sh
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

  # A unique file name, because a run in another worktree may be making the
  # same seed.
  local PARTIAL
  mkdir -p "$SEEDS"
  PARTIAL="$(mktemp "$SEED.XXXXXX")"
  "${COMPOSE[@]}" run --rm --no-deps -T --entrypoint tar frigate \
    -C /media/frigate -cf - . >"$PARTIAL"
  mv "$PARTIAL" "$SEED"
}

start() {
  # Expire seeds older than `SEED_DAYS`.
  if [[ -d "$SEEDS" ]]; then
    find "$SEEDS" -type f -mtime "+$SEED_DAYS" -delete
  fi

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
      docker compose --file "$SANDBOX/compose.yml" --project-name "$2"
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
