#!/bin/bash

# Prints the Docker Compose project name of one of this worktree's sandboxes:
#
#   project-name.sh dev | e2e-test

set -euo pipefail
cd "$(dirname "$0")/.."

# Each worktree gets its own sandboxes, so one worktree can't replace another's
# containers. Docker accepts only lowercase letters, digits, dashes and
# underscores in the name.
WORKTREE="$(basename "$PWD")"
WORKTREE="${WORKTREE,,}"
echo "acc-$1-${WORKTREE//[^a-z0-9_-]/-}"
