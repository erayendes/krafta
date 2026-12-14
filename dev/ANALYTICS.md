# Analytics — krafta

## Stack and transport

- **Protocol:** Google Analytics 4 Measurement Protocol (`POST https://www.google-analytics.com/mp/collect`).
- **Module:** `src/telemetry.ts` (dependency-free TypeScript ESM, Node >= 22).
- **Constants:** `GA4_MEASUREMENT_ID = 'G-T4XDWQQQJ3'`; `GA4_API_SECRET` is the constant in `src/telemetry.ts`, currently empty. An empty secret makes `track()` do nothing: no state write, child process or notice, even in debug mode.
- **Delivery:** `track(name, params)` builds and base64-encodes the payload, spawns `process.execPath <dist/src/telemetry.js> send <base64>` with `stdio: 'ignore'`, `detached: true`, `windowsHide: true`, and calls `child.unref()`. The child makes one POST with `AbortSignal.timeout(1500)`, ignores delivery errors and exits 0. Normal delivery does not wait for the network and never changes the CLI exit code.
- **State and identity:** a random UUID is stored as `telemetry.clientId` in `~/.config/krafta/state.json`, `%APPDATA%\krafta\state.json` on Windows, or `$KRAFTA_STATE_DIR/state.json`. On non-Windows systems, `XDG_CONFIG_HOME` overrides `~/.config`. The ID is not derived from the machine, user or project. Other state fields are preserved.
- **First-run notice:** after the first event is queued, the CLI prints the notice once to stderr and stores `telemetry.noticeShown` in the same file. stdout, including `--json`, stays clean. No notice is shown when telemetry is disabled. Delivery and state persistence are best effort; an unwritable state file can cause a new ID and notice on the next run.

## Common parameters and limits

Payload shape: `{ client_id, user_properties, events: [{ name, params }] }`.

| Parameter | Type | Value / rule |
|---|---|---|
| `app_version` | string | Version from the package's `package.json`; fallback `0.0.0`. |
| `release_channel` | string | `beta` if the version contains `-`, otherwise `stable`. |
| `platform` | string | `process.platform` (`darwin`, `linux`, `win32`, etc.). |
| `os_major` | string | Major component of `os.release()`. |
| `session_id` | string | Unix timestamp in seconds. |
| `engagement_time_msec` | number | `1`. |

`user_properties` carries `app_version`, `release_channel`, `platform` and `os_major`, each as `{ value }`.

`buildPayload()` requires a non-empty client ID. Event and parameter names must match `^[a-z][a-z0-9_]{0,39}$`. Values must be strings (truncated to 100 characters) or finite numbers. At most 25 parameters are kept, including the common parameters, which cannot be overwritten. The CLI passes only the fixed command name and result; it never passes URLs, paths, selectors, rule names, finding counts, error messages, page contents, file contents or other free text.

## Gating and environment variables

| Variable / condition | Effect |
|---|---|
| Empty `GA4_API_SECRET` | `track()` does nothing, including in debug mode. |
| `KRAFTA_TELEMETRY=0 \| false \| off` | Disables telemetry completely, including debug. No state write, spawn or notice. Values are trimmed and case-insensitive. |
| `DO_NOT_TRACK=1 \| true` | Same opt-out behavior. Values are trimmed and case-insensitive. |
| `CI` (any non-empty value) | Disables telemetry. |
| `NODE_ENV=test` | Disables telemetry. |
| `NODE_TEST_CONTEXT` (non-empty, set by `node --test`) | Disables telemetry. |
| `.git` entry beside the package's `package.json` | Disables telemetry in local checkouts, including worktrees with a `.git` file. The user's working directory is not checked. |
| `KRAFTA_TELEMETRY_DEBUG=1` | Overrides only the CI/test/local-checkout gates, never opt-out or the empty secret. Runs the sender synchronously (3-second child timeout) against `https://www.google-analytics.com/debug/mp/collect` and prints `validationMessages` to stderr. |
| `KRAFTA_TELEMETRY_OUT=<path>` | Test sink: the sender appends one JSON payload per line instead of calling `fetch`. Does not override `track()` gating. |
| `KRAFTA_STATE_DIR=<directory>` | Overrides the state directory. Does not enable telemetry. |

## Event dictionary

| Event | Trigger | Parameters (allowed values) | Purpose |
|---|---|---|---|
| `command_used` | Once per recognized CLI command, in `bin/krafta.ts` immediately before exit, including command errors. | `cmd`: `check` \| `audit` \| `scan` \| `tile` \| `init` \| `skill`; `result`: `pass` (exit 0), `findings` (exit 1), `error` (exit 2 / thrown error). | Command adoption and completion outcomes. |

The result follows the exit code: an audit that finishes with findings still sends `pass` if it exits 0. `init --skill` sends only `command_used` with `cmd: init`. No additional events or counts are sent.

## Events intentionally not sent

- Help (`--help`, `-h`), version (`--version`, `-v`), missing commands and unknown commands.
- Library and Playwright API calls.
- Commands when any opt-out applies, when the secret is empty, or when non-user gating applies without debug.

## Tests

`test/telemetry.test.ts` uses temporary installed-package copies with a test-only secret and `KRAFTA_TELEMETRY_OUT`. A preload disables `fetch` in test subprocesses and their telemetry children. The real source constant remains untouched and no GA4 requests are made.
