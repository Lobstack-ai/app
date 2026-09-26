# Releasing

What to obtain, where to put it, and what happens if you have not got it yet.

The release workflow is deliberately usable before any of this exists. Every
signing step skips cleanly when its secret is absent, so you can tag a build
today, get three installers, and install them yourself. What you cannot do is
hand them to somebody else — that is what the rest of this page buys.

---

## The short version

Bump the version, rehearse, then tag.

```bash
# 1. One version, everywhere. tauri.conf.json is the authority; it names the
#    installer files and it is what the updater compares.
node scripts/check-versions.mjs

# 2. Rehearse. Builds all three platforms and publishes nothing.
#    Do this on main and wait for three green legs.
gh workflow run release.yml --ref main       # or the Actions tab

# 3. Only then tag.
git tag v0.2.0 && git push --tags
```

The tag push builds on Windows, macOS and Linux, checks that the tag matches
`tauri.conf.json`, runs `pnpm verify --phase=pkg`, and opens a **draft** release
with the artifacts attached. Draft, because somebody should install one before
the world can.

**Rehearse first, and mean it.** `publish` has `needs: build`, so one failing
platform means no release at all — not a partial one. That is exactly how v0.1.0
ended up as a hand-uploaded `.exe` with no macOS build, no Linux build, no
`.sig` and no updater payload: the macOS leg failed on `codesign --sign ""`,
`publish` was skipped, and the artifacts CI had successfully built for the other
two platforms were thrown away with the run.

### The version bump is five places, and nothing used to check

`scripts/check-versions.mjs` now runs in CI and again in the release workflow,
where a tag push also has to match `tauri.conf.json`. Before it existed, tagging
`v0.2.0` without editing that file produced installers called
`Lob-Bot-0.1.0-x64-setup.exe` and an updater manifest that would never offer
them — a release that passes every check, uploads real files, and cannot be
installed as an upgrade by anyone.

The sites: `apps/desktop/src-tauri/tauri.conf.json`, every workspace
`package.json`, `src-tauri/Cargo.toml` **and** `Cargo.lock`, `DAEMON_VERSION` in
`packages/server/src/main.ts`, and the MCP server version in
`packages/browser/src/server.ts`.

---

## What each secret buys

### Update signing — do this first, it is free

Tauri signs update payloads with its own keypair, unrelated to any certificate
authority. Without it the app builds and installs fine; it just cannot ever be
offered an update, which means every fix is a fresh download for every user.

```bash
pnpm --filter '@harness/desktop' exec tauri signer generate -w ~/.tauri/harness.key
```

| Secret | Value |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | contents of `~/.tauri/harness.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | the password you chose |
| `TAURI_UPDATER_PUBKEY` | contents of `~/.tauri/harness.key.pub` |
| `HARNESS_UPDATE_ENDPOINT` | `https://www.lobstack.ai/api/lob-bot/update/{{target}}/{{arch}}/{{current_version}}` |

Paste that value exactly, braces and all. Tauri substitutes the three
placeholders itself before it asks: `{{target}}` is `linux`, `windows` or
`darwin`, `{{arch}}` is `x86_64`, `i686`, `aarch64` or `armv7`, and
`{{current_version}}` is whatever the installed copy is running.

## Channels, and what a rehearsal tag actually does

A tag with a hyphen in it — `v0.5.0-rc.1` — is published as a **prerelease**.

That has meant "installable by anyone who wants it, never offered to an
installed copy as an update" in this file and in `release.yml` for a while, and
until 2026-09-26 it was half true. The site resolves a release from the
releases LIST (`/releases/latest` is no use here), and that lookup filtered
drafts and sorted by date without ever reading `prerelease` — so a rehearsal
tag would have become the download on the site and been offered to every
installed copy within the minute.

It is true now. `findRelease` takes a channel:

| Channel | Serves | Who gets it |
| --- | --- | --- |
| `stable` | newest non-prerelease | the download button, and every installed copy that does not ask otherwise |
| `beta` | newest of either | a build whose endpoint ends `?channel=beta` |

An absent or unrecognised channel is `stable`, deliberately: a typo in the
value below should hold a machine back, never push it onto a build nobody has
soaked.

**To cut a beta build**, set the endpoint to

    https://www.lobstack.ai/api/lob-bot/update/{{target}}/{{arch}}/{{current_version}}?channel=beta

and tag `v0.5.0-rc.1`. Those copies are offered the rc; everyone else stays on
the last stable tag until you cut one without a hyphen.

**Why bother.** v0.4.11 shipped a `icon.png` that had grown from 512 to 1024
pixels, which macOS has no icon type for. The macOS job died in the bundler,
`publish` needs all three platforms, and the whole release sat as a draft. That
one was caught by the build. The next one will not be — and every tag today
reaches every install at once, which is a lot of blast radius for a product
whose updater works.

It is not a `latest.json`, and that is the one thing to get right about it. A
static manifest is a file with a `platforms` map in it; this is a **dynamic
endpoint**, which answers a single object — `url`, `version`, `signature`, and
optionally `notes` and `pub_date` — for the one platform that asked. `200` means
there is an update, `204 No Content` means there is not. The two formats are not
interchangeable: point the app at one and serve the other and the update simply
never happens.

It is served from the website repository, not from here, and it has to be:
`Lobstack-ai/lob-bot` is private, the updater carries no credential, and a URL
pointing at a private release asset is a 404 on every machine in the world. So
the manifest's `url` points back at `lobstack.ai`, which holds a GitHub token
server-side and streams the payload through. The handler is
`src/app/api/lob-bot/update/[target]/[arch]/[version]/route.ts` in the
`lobstack` repo.

Two consequences worth knowing before the first update ships:

- **The endpoint answers 204 for anything it is not certain of** — no release,
  no updater artifact for that target and architecture, no `.sig` to read a
  signature out of, or a release that is not strictly newer than the caller.
  Silence from it is not a failure to investigate; it is the designed answer.
- **It will not serve a release below the floor it holds.** That floor currently
  excludes `v0.1.0`, which installs and never connects. The first release that
  can ever be offered as an update is the first one above it.
- **It must only look at published releases.** Every tag build opens a *draft*
  and attaches its installers to it, and a draft's assets are already reachable
  with a token — which the endpoint has. An endpoint that walks every release
  therefore hands a build to the entire installed base the moment CI goes green,
  hours before anybody decided to publish it, which is precisely the gate the
  draft exists to be. Filter on `draft == false`; GitHub's `/releases/latest`
  already does. While a release is still a draft, a user who presses *Check for
  updates* is told they are on the latest version, which is the correct answer.

**A build without these two secrets is not broken, and now says so.** The
Settings screen shows the *Updates* section in every desktop build. Without a
channel the button is disabled under a line explaining that this build was
produced without the release signing key and that new versions have to be
installed by hand. It used to hide the whole section instead, which from the
outside is indistinguishable from a control that does nothing. The release
workflow raises a warning on any tag built without them, and
`scripts/verify-release.mjs` prints the channel — or its absence — at the end of
every build.

The private key never enters this repository. `scripts/configure-updater.mjs`
writes the public half into `tauri.conf.json` at build time and refuses an
endpoint that is not https — the signature would still be checked, but there is
no reason to accept the downgrade.

**Keep the private key somewhere you will still have it in two years.** Lose it
and every installed copy stops accepting updates permanently; there is no
recovery, only a new installer that everybody has to download by hand.

### Windows — SmartScreen

Unsigned, SmartScreen shows "Windows protected your PC" and hides the run
button behind *More info*. Most people stop there.

- **OV certificate** — roughly $200–400/year. The warning fades as the
  certificate accrues reputation, which takes downloads and time.
- **EV certificate** — more expensive, no reputation period.

Both now require the private key on a hardware token or in a cloud HSM, which
is why this is CI plumbing rather than a local build step. Issuers include
DigiCert, Sectigo and SSL.com; validation of your identity is the slow part.

| Secret | Value |
| --- | --- |
| `WINDOWS_CERTIFICATE` | the `.pfx`, base64-encoded |
| `WINDOWS_CERTIFICATE_PASSWORD` | its password |

### macOS — not a warning, a refusal

An unsigned, un-notarized `.dmg` downloaded from the internet does not warn on
current macOS. It says the app is damaged and offers to move it to the bin.
There is no *More info*. As far as the user is concerned you shipped a broken
file.

You need an Apple Developer account ($99/year), a **Developer ID Application**
certificate, and notarization — Apple has to see the build, not just your
signature on it.

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | the Developer ID `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | its password |
| `APPLE_SIGNING_IDENTITY` | e.g. `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | the Apple ID that owns the account |
| `APPLE_PASSWORD` | an **app-specific password**, not your Apple ID password |
| `APPLE_TEAM_ID` | ten characters, from the developer portal |

Tauri notarizes automatically once all four of the bottom rows are set.

---

## How to tell whether it worked

`scripts/verify-release.mjs` runs at the end of every build and prints each
artifact with its actual signing status — asked of the operating system, not
inferred from whether a secret happened to be present. Those are two different
claims and only the second one matters to a user.

It distinguishes the case that catches people out: on macOS, *signed* and
*notarized* are not the same thing, and only the second gets a downloaded app
past Gatekeeper. A build that is signed but not notarized is reported as a
failure in waiting, not a success.

It does not fail on unsigned artifacts, because shipping unsigned is a
legitimate decision early on. Pass `--require-signed` when it stops being one.

---

## Before the first real release

- [ ] Generate the updater keypair and store the private half somewhere durable
- [ ] Start the Windows certificate application — identity validation is the
      long pole and blocks nothing else
- [ ] Start the Apple Developer enrolment for the same reason
- [x] Decide where the manifest and the artifacts live — the artifacts stay on
      the GitHub release, and `lobstack.ai` serves both the manifest and the
      bytes because this repository is private
- [ ] Set `HARNESS_UPDATE_ENDPOINT` to the value in the table above, and check
      the build log says `updater: configured` rather than `not configured`
- [ ] Install a build on a machine that has never had the workspace on it
- [ ] Install it on a *second* machine, and then update it from the first
      version to the second — an update path nobody has walked is not a
      feature, it is a hypothesis
