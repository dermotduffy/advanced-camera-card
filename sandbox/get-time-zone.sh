#!/bin/bash

# Prints the host's time zone, e.g. `America/Los_Angeles`, for the sandbox and
# the test browser, so tests read dates the same way as a browser on the host.

set -euo pipefail

# The dev container sets `TZ` to the host's time zone.
if [[ -n "${TZ:-}" ]]; then
  echo "$TZ"
# Linux and macOS link `/etc/localtime` to the time zone's file, e.g.
# `/usr/share/zoneinfo/America/Los_Angeles`.
elif ZONE="$(readlink /etc/localtime)"; then
  echo "${ZONE#*/zoneinfo/}"
else
  echo UTC
fi
