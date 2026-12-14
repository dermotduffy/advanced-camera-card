# Developing

> [!NOTE]
> Want to contribute? Development help [**welcome**](https://github.com/dermotduffy/advanced-camera-card/issues/1248)!

## Building

This project uses [Volta](https://github.com/volta-cli/volta) to ensure a
consistent version of Node and Yarn are used during development. If you install
Volta in your environment, you should not need to worry about which version of
both to choose. **Note:** the dev container already comes with Volta installed.

However, if you are not using Volta, you can check the `volta` key in the
`package.json` to see which version of Node and Yarn should be used.

```sh
$ git clone https://github.com/dermotduffy/advanced-camera-card
$ cd advanced-camera-card
$ yarn install
$ yarn run build
```

Resultant build entry file will be in `dist/advanced-camera-card.js`. This could be
installed via the [manual installation
instructions](advanced-installation.md?id=manual-installation).

To rebuild as the source changes:

```sh
$ yarn start
```

This writes to `dist/` just like a normal build so that Home Assistant reading
the card from a path on disk picks each rebuild up. To have Home Assistant read
from a URL instead, use `yarn preview` which serves `dist/` on port 10001.

## Testing

### Unit tests

```sh
$ yarn run test       # Run the unit tests.
$ yarn run coverage   # Run them with a coverage report.
```

### Browser tests

Component tests that mount the card in real browsers: Chromium, Firefox and
WebKit.

```sh
$ yarn run test:browser
$ VITEST_BROWSER=chromium yarn run test:browser   # One browser only.
```

### Dist tests

Tests of the built card in `dist/`, in the real browsers: Chromium, Firefox and
WebKit. They test whatever `dist/` holds, so keep `yarn start` running or run
`yarn run build` first.

```sh
$ yarn run test:dist
```

### End-to-end tests

The end-to-end tests run the built card on a real Home Assistant, in Docker.
Like the dist tests, they test whatever `dist/` holds.

```sh
$ yarn run test:e2e          # Start a sandbox, run the tests, remove it.
$ yarn run test:e2e -g MSE   # Arguments go to Playwright.
$ yarn run test:e2e:down     # Remove a sandbox left by a killed run.

# Against the Home Assistant beta.
$ E2E_HOME_ASSISTANT_IMAGE=homeassistant/home-assistant:beta yarn run test:e2e

# Against an unreleased Frigate integration: any branch or commit.
$ E2E_FRIGATE_INTEGRATION_REF=<branch or commit> yarn run test:e2e

# With a new Frigate seed (see below).
$ E2E_FRIGATE_RESEED=1 yarn run test:e2e

# With a video of each test's card (whether passed or failed) in
# `.playwright/results/recordings/`.
$ E2E_RECORD=1 yarn run test:e2e -g MSE
```

Each worktree gets its own sandbox (`sandbox/`), which runs:

- Home Assistant, with the Frigate integration and a folder of a camera's
  clips.
- Frigate, with an MQTT broker.
- go2rtc, serving test signal streams and two recorded camera videos
  (`sandbox/assets/`).
- Playwright, in its own container.

The first run downloads about `4GB` of images.

Frigate takes about 5 minutes to detect the people in the video. To skip that
wait, a run caches Frigate's state as a seed in
`~/.cache/advanced-camera-card/e2e/`. Later runs start Frigate from that seed,
with detection off, so tests see the same reviews every time. A run makes a new
seed only when the Frigate image, the video or the configuration changes. All
worktrees share the seeds.

All tests in a run share one Home Assistant. A test that changes entities (e.g.
toggles a light) must declare a Playwright lock for each entity, e.g.
`{ lock: ['light.office'] }` in the test's details. This ensures the entities
have a known starting state (`off`) and that multiple tests don't interact with
the same entities at the same time.

Each run writes a report to `.playwright/e2e-test-report.html`. For each failed
test, the report shows the card's video and diagnostics, the error, a
screenshot, a video of the whole page and a Playwright trace. The card's video
is also saved in `.playwright/results/recordings/`.

### Examples

An example in [`examples.md`](examples.md) is often the quickest way for a user
to learn a feature, so add one for anything new and significant that users may
configure.

Every example has an end-to-end test to verify it stays working, and a recording
of that test along with its YAML, to show a reader what to expect:

1. Write the example's YAML in `docs/examples/<section>/<name>.yaml`, where
   `<section>` is the example's section in `examples.md` (e.g. `cameras`), using
   the sandbox's entities (`sandbox/setup/const.ts`).

2. Write the test in `tests/e2e/examples/<section>/<name>.e2e.test.ts`, one test
   per file. The test shows the YAML with `showExample`. Where the test config
   must differ from the example config that is shown to the user, it sets each
   different value with `showExample`'s `set` option, with a comment saying why.

   > [!TIP]
   > The recording shows only the card boundary by default. To include anything
   > beyond it (e.g. a menu reaching past the card's edge, or the card in
   > fullscreen), the test should call `recording.include(<locator>)` while the
   > element is shown.

3. Add the user-facing example test to `examples.md`, along with a link that will automatically include the example YAML:

   ```md
   [](examples/cameras/multiple-cameras.yaml ':include :type=code')
   ```

4. Add a block for the recording under the example's YAML. The recording's URL
   follows the test's path, e.g.
   `tests/e2e/examples/cameras/multiple-cameras.e2e.test.ts` is recorded to
   `https://media.card.camera/examples/cameras/multiple-cameras.avif`:

   ```md
   <details>
     <summary>Screenshot</summary>

   ![Description of the example](https://media.card.camera/examples/cameras/multiple-cameras.avif)

   </details>
   ```

   The recording appears once the maintainer uploads it before the next release
   (see below), and until then `yarn run docs:check:links` reports it as
   a broken link. To watch it before then, record the test ...

   ```sh
   $ yarn run docs:recordings:record <test file>
   ```

   ... then watch the AVIF it lists.

`yarn run test` fails if an example's YAML or recording block is missing from the
docs, or if the docs show a YAML or recording that no example has (e.g. after a
test file is renamed). No pull request check uploads or fetches a recording.

#### Maintaining recordings

Recordings are stored in Cloudflare R2, not in git, where each re-recording
would add to the repository's size in perpetuity. Only the maintainer can upload
recordings:

1. Export `CLOUDFLARE_API_TOKEN` (with R2 edit permission) and
   `CLOUDFLARE_ACCOUNT_ID`.
2. Before a release that adds or changes an example, record that example. With
   no test file, it records every example.

   ```sh
   $ yarn run docs:recordings:record tests/e2e/examples/cameras/multiple-cameras.e2e.test.ts
   ```

3. Watch each recording it lists, then upload them:

   ```sh
   $ yarn run docs:recordings:upload
   ```

4. Check every links in the docs (including recordings).

   ```sh
   $ yarn run docs:check:links
   ```

5. Once the release reaches `main`, which the docs are published from, run the
   following command from `main` to delete recordings that no longer have
   examples. It will ask for confirmation before deleting:

   ```sh
   $ yarn run docs:recordings:prune
   ```

### All tests

```sh
$ yarn run test:all
```

Runs every suite above, carrying on past a failed one, and writes one report of
them all to `.allure-report/index.html`. To report on one suite alone, run it
under Allure, e.g. `yarn run allure run -- yarn run test`. In CI, the
`Test / Generate Report` job uploads the unified report as an artifact on every
run and links it from the run's summary.

## Releasing

### Release Philosophy

Post `v6.0.0`, all releases are automated with ([semantic-release](https://github.com/semantic-release/semantic-release)) after every merged commit. This significantly reduces the time between merge and ability for users to try the change, but also entirely removes the "emotional notion" that a new major release version (i.e. `v6` -> `v7`) contains major new features. Rather it may simply contain a single backwards incompatible change.

Releases follow [Semantic Versioning](https://semver.org/) with the following definitions:

- **MAJOR** version changes for any backwards incompatible changes (excluding functionality marked as experimental). This means any change that would _require_ users to update their card config, regardless of whether that update is automated or manual.
- **MINOR** version changes for any functionality added in a backwards compatible manner. This may mean new features or behavioral changes that do not require a card update.
- **PATCH** version changes for backward compatible bug fixes

### Manual Releases

1. Merge a PR that contains only a `package.json` version number bump.
1. Go to the [releases page](https://github.com/dermotduffy/advanced-camera-card/releases).
1. A release draft will automatically have been created, click 'Edit'.
1. Use the same version number for the release title and tag.
1. Choose 'This is a pre-release' for a beta version.
1. Hit 'Publish release'.

## Translations

To add translations, you can manually edit the JSON translation files in
`src/localize/languages` or use the [inlang](https://inlang.com/) online editor.

## Using a dev container

[![Open in Dev Containers](https://img.shields.io/static/v1?label=Dev%20Containers&message=Open&color=blue&logo=visualstudiocode)](https://vscode.dev/redirect?url=vscode://ms-vscode-remote.remote-containers/cloneInVolume?url=https://github.com/dermotduffy/advanced-camera-card)

The [VS Code Dev
Containers](https://code.visualstudio.com/docs/devcontainers/containers)
extension opens this repository in a container with everything needed to build
and test the card, next to a Home Assistant that runs the card:

1. Clone the repository and open it in VS Code.
2. Reopen the folder in the dev container.
3. Press `F5` to open Chrome on the card's dashboard.

The dev container runs on the same sandbox (`sandbox/`) as the end-to-end tests,
with its own copy for each worktree:

- Home Assistant (port `8123` or the next available one), which logs browsers
  in without a password.
- Frigate, with the Frigate integration and an MQTT broker (Frigate on port
  `5000` or the next available one). Frigate detects the people in its camera's
  video as they appear, so reviews start to arrive about a minute after Frigate
  starts.
- go2rtc, serving test signal streams.

Home Assistant loads the card from `dist/`, which `yarn start` rebuilds after
every change (VS Code runs it when the folder opens). Home Assistant tells
browsers to cache the card, so hard-reload the page to see a change. The Chrome
window that `F5` opens needs only a normal reload, because VS Code's debugger
turns its cache off.

VS Code stops the dev container sandbox when its window closes. Over Remote-SSH
this may not work, due to a VS Code
[bug](https://github.com/microsoft/vscode-remote-release/issues/8991).

Stop it from the host with:

```sh
$ yarn run dev:stop
```

The dev container sandbox keeps its state, such as changes to the dashboard, until it is removed from the host with:

```sh
$ yarn run dev:down
```

> [!WARNING]
> Your browser runs outside the sandbox, so it can't play a card that connects
> to one of the sandbox's containers by name, such as a `go2rtc` camera at
> `http://go2rtc:1984`.

### Documentation

Docs are served with [Docsify](https://docsify.js.org/) from the `docs/` directory and validated with:

```sh
$ yarn run docs:check:links
```

Run this before submitting a documentation PR.
