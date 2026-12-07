#!/bin/bash

# Runs every test suite, carrying on past a failed one, and fails if any failed.
# `yarn test:all` runs this under `allure run`, which generates a report on
# every suite.

set -uo pipefail
cd "$(dirname "$0")/.."

status=0
for suite in test test:browser test:dist test:e2e; do
  yarn run "$suite" || status=1
done

exit "$status"
