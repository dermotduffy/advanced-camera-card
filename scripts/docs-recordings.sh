#!/bin/bash

#   docs-recordings.sh record [example test files]
#     - Records the examples into `.playwright/docs-recordings/` for review.
#
#   docs-recordings.sh upload
#     - Uploads the recordings in `.playwright/docs-recordings/` to Cloudflare
#       R2, which serves them to the docs, then deletes them.
#     - Needs `CLOUDFLARE_API_TOKEN` (with R2 edit permission) and
#       `CLOUDFLARE_ACCOUNT_ID` in the environment.
#
#   docs-recordings.sh prune
#     - Deletes the recordings of examples that no longer exist.
#     - Needs the same credentials as `upload`.
#     - Run it from `main`, which card.camera publishes: from another branch it
#       could delete a recording the published docs still show.
#
# Each example is a test in its own file under `tests/e2e/examples/`, and its
# recording's URL mirrors that file's path, e.g.
# `tests/e2e/examples/cameras/multiple-cameras.e2e.test.ts` is recorded to
# `https://media.card.camera/examples/cameras/multiple-cameras.webp`.

set -euo pipefail
cd "$(dirname "$0")/.."

readonly BUCKET=advanced-camera-card-media
readonly URL=https://media.card.camera

# Wrangler needs a newer Node than the repository's, so npx fetches one for it.
readonly WRANGLER=(npx --yes -p node@22.22 -p wrangler@4.173.1 -- wrangler)

# Hide wrangler's banner, which advertises Cloudflare's `cf` CLI on every call:
# `cf` cannot replace wrangler yet, since its upload cannot set Cache-Control.
export WRANGLER_HIDE_BANNER=true

# `tests/e2e/fixtures.ts` saves each test's recording here, under its test
# file's path, e.g. `examples/cameras/multiple-cameras/<test title>.webp`.
readonly RECORDINGS=.playwright/results/recordings

# `record` copies each example's recording here, under its bucket key, e.g.
# `examples/cameras/multiple-cameras.webp`.
readonly REVIEW=.playwright/docs-recordings

require_credentials() {
  # Stop the script with an error if either variable is unset or empty.
  : "${CLOUDFLARE_API_TOKEN:?must be set}" "${CLOUDFLARE_ACCOUNT_ID:?must be set}"
}

record() {
  local file
  for file in "$@"; do
    if [[ "$(realpath -m --relative-to=. -- "$file")/" != tests/e2e/examples/* ]]; then
      echo "$file is not an example: examples are under tests/e2e/examples/." >&2
      exit 1
    fi
  done

  # `set -e` stops the script here if a test fails, leaving `$REVIEW` as it was.
  E2E_RECORD=1 ./scripts/test-e2e.sh run "${@:-tests/e2e/examples}"

  local folders folder
  mapfile -t folders < <(
    find "$RECORDINGS/examples" -name '*.webp' -printf '%h\n' 2>/dev/null | sort -u
  )
  if [[ "${#folders[@]}" -eq 0 ]]; then
    echo "No example was recorded." >&2
    exit 1
  fi

  # Verify each example file produces a single recording, since it has a single
  # URL.
  for folder in "${folders[@]}"; do
    if [[ "$(find "$folder" -name '*.webp' | wc -l)" -ne 1 ]]; then
      echo "${folder#"$RECORDINGS/"} holds more than one test." >&2
      exit 1
    fi
  done

  rm -rf "$REVIEW"
  local key
  for folder in "${folders[@]}"; do
    key="${folder#"$RECORDINGS/"}.webp"
    mkdir -p "$(dirname "$REVIEW/$key")"
    cp "$(find "$folder" -name '*.webp')" "$REVIEW/$key"
  done

  echo
  echo "Verify these recordings, then upload them with 'yarn run docs:recordings:upload':"
  find "$REVIEW" -name '*.webp' | sort
}

upload() {
  require_credentials

  local keys key
  mapfile -t keys < <(cd "$REVIEW" 2>/dev/null && find examples -name '*.webp' | sort)
  if [[ "${#keys[@]}" -eq 0 ]]; then
    echo "Nothing to upload: record examples with 'yarn run docs:recordings:record'." >&2
    exit 1
  fi

  for key in "${keys[@]}"; do
    # Cache for only an hour, since re-recordings reuse the URL.
    "${WRANGLER[@]}" r2 object put "$BUCKET/$key" --remote --file "$REVIEW/$key" \
      --content-type image/webp --cache-control 'public, max-age=3600'

    echo
    echo "Uploaded $URL/$key, shown in the docs with:"
    printf '%s\n' \
      '' \
      '<details>' \
      '  <summary>Recording</summary>' \
      '' \
      "![Description of the example]($URL/$key ':size=400')" \
      '' \
      '</details>' \
      ''
  done

  echo "Uploaded recordings:"
  for key in "${keys[@]}"; do
    echo "$URL/$key"
  done

  # Delete the uploaded recordings, so an `upload` without a new `record` fails
  # instead of re-uploading them.
  rm -r "$REVIEW"
}

prune() {
  require_credentials

  local listing keys key

  # Wrangler cannot list a bucket, but Cloudflare's API can.
  listing="$(curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/$BUCKET/objects?prefix=examples/&per_page=1000")"
  keys="$(node -e '
    const { result, result_info } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    if (result_info?.is_truncated) {
      throw new Error("The bucket holds more recordings than one page lists.");
    }
    for (const { key } of result) {
      console.log(key);
    }' <<<"$listing")"

  local orphans=()
  for key in $keys; do
    if [[ ! -f "tests/e2e/${key%.webp}.e2e.test.ts" ]]; then
      orphans+=("$key")
    fi
  done
  if [[ "${#orphans[@]}" -eq 0 ]]; then
    echo "Nothing to prune."
    return
  fi

  echo "These recordings have no example:"
  for key in "${orphans[@]}"; do
    echo "  $URL/$key"
  done

  local answer
  read -r -p "Delete ${#orphans[@]} recording(s)? [y/N] " answer || true
  if [[ "$answer" != [yY] ]]; then
    echo "Nothing deleted."
    return
  fi

  for key in "${orphans[@]}"; do
    "${WRANGLER[@]}" r2 object delete "$BUCKET/$key" --remote
    echo "Deleted $URL/$key"
  done
}

case "${1:-}" in
record)
  shift
  record "$@"
  ;;
upload)
  upload
  ;;
prune)
  prune
  ;;
*)
  echo "Usage: $0 record [example test files] | upload | prune" >&2
  exit 1
  ;;
esac
