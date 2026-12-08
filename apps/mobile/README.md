# Lobstack for iPhone (`apps/mobile`)

The iPhone app: a Tauri 2 app, bundle id `ai.lobstack.app`, separate from the
desktop app in `apps/desktop` (`ai.lobstack.lobbot`). Its window shows the phone
screens from `packages/ui` (`phone.html`, `src/phone/`), built on their own by
`pnpm --filter @harness/ui build:phone` into `packages/ui/dist-phone/`.

Today it is a shell: no sync, no keys, no push. Opened as is, it says sync is
coming; `phone.html?fixtures=1` shows the screens with sample data. The native
plugin (Secure Enclave keys, Face ID, push), SQLite and the rest follow in the
next PRs of the Phase 2 iPhone spec (N2, N3, N5).

## Building it

iOS apps need Xcode, so builds run on Codemagic's Mac (`codemagic.yaml` at the
repo root), never on the GitHub CI. A build starts in one of two ways:

- push a tag `mobile-vX.Y.Z`, for example `git tag mobile-v0.1.0 && git push origin mobile-v0.1.0`;
- or press **Start new build** on the app's page in Codemagic and pick the
  `ios-testflight` workflow.

Each build is signed by Codemagic and uploaded to **TestFlight**. Install it
from the TestFlight app on the iPhone.

The version is `version` in `src-tauri/tauri.conf.json`; the build number is
Codemagic's build number. Bump the version here, then tag it.

## Not in git yet

`src-tauri/gen/apple` (the Xcode project) is made by `tauri ios init`, which
needs a Mac. Until one has made it, every Codemagic build makes it fresh before
building. Once it exists it can be committed here, so entitlements and the
notification extension can live in it.

## Scripts

`pnpm --filter @harness/mobile ios:init`, `ios:dev` and `ios:build` run the
Tauri iOS commands, on a Mac only. There is deliberately no `build` script, so
`pnpm -r build` on Linux or Windows never tries to build the iPhone app.
