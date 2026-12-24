# Changelog

## Unreleased

- `krafta scan` has a new `feedback` scanner. It runs by default and finds:
  - notification permission asked at launch;
  - interface sounds that still play when the silent switch is on;
  - a long-press haptic on a normal tap;
  - `navigator.vibrate` with no visible change alongside it.

  Its findings are warnings and info, so the default `--fail-on high` does not fail on them.
- New skill reference: haptics, sound and notifications. It covers which event gets which feedback and when to ask for notification permission. It also lists what to check on a device.

## 0.1.2

- No telemetry notice on first run. The README explains what is collected and how to turn it off.

## 0.1.1

- Anonymous CLI usage telemetry via GA4 Measurement Protocol, with opt-out controls and a one-time stderr notice. Off in CI, tests and local checkouts.

## 0.1.0

First release. krafta combines [lintapple](https://github.com/gholtzap/lintapple) and [interface-craft](https://github.com/harun-yardimci/interface-craft) in one package.

- `krafta check`: the design-policy gate from lintapple, with class and attribute theme toggles, storage state for signed-in pages, and `CHROME_PATH`.
- `krafta audit`: the interface-craft render audit in strict TypeScript. It also runs the gate rules in the same pass, lists them first, and numbers them on the annotated screenshot.
- `krafta scan`: the interface-craft theme, token and hit-area scanners in TypeScript, with config exceptions and inline `krafta-ignore` comments that need a reason.
- `krafta tile`, `krafta init`, `krafta skill`.
- One `krafta.config.json` with a JSON schema. A lintapple `ui-policy.json` still works.
- One agent skill for Claude Code and Codex, also installable as a Claude Code plugin.
- `expectUI` for Playwright tests.
