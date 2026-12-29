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

# 4. Once the release is published, tell the site. In the lobstack repo, add
#    the version at the top of src/lib/app-releases.ts: About's "What's
#    shipped" and /docs/changelog both read it. Then the posts (the issue
#    announce.yml opens lists both).
```

The tag push builds on Windows, macOS and Linux, checks that the tag matches
`tauri.conf.json`, runs `pnpm verify --phase=pkg`, and opens a **draft** release
with the artifacts attached. Before anything is attached, the finished Windows and
Mac apps are installed on a clean machine, opened twice, and (Windows) put over the
last release while it runs (`scripts/try-installed.mjs`); the pictures it takes are
on the run. Draft, because somebody should still look at one before the world can. The release body is `release-notes/vX.Y.Z.md` when that file is
in the tagged commit, and GitHub's generated notes when it isn't, so write it in
the version-bump PR.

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
the updater was built while `Lobstack-ai/app` was private, it carries no credential, and a URL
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

## Code signing

Operating-system signing: what makes SmartScreen and Gatekeeper accept an
installer. Separate from the update signing above, which the app itself checks.

### What happens while there are no certificates

Nothing breaks, and nothing pretends. Every signing step is skipped when its
secret is absent; `scripts/configure-signing.mjs` records the result as
`VITE_CODE_SIGNED`, and the app built from that run says **"This build is not
code-signed — see why"** under Settings → Updates, with the reason in plain
words. `verify-release.mjs` prints the same fact on the run. The OS warning is
never the only signal a person gets.

Turning signing on is adding secrets. No file changes: the script writes
the Windows signing config into `tauri.conf.json` on the runner, the same way
`configure-updater.mjs` writes the update channel.

### Windows — SmartScreen

Unsigned, SmartScreen shows "Windows protected your PC" and hides the run
button behind *More info*. Most people stop there.

Three ways to sign, in the order the build prefers them. Set **one**.

**1. Azure Artifact Signing (recommended).** Microsoft's own signing service,
called *Trusted Signing* until early 2026 — same product, same prices, and the
portal and docs now say "Artifact Signing". $9.99/month (Basic: 5,000
signatures, then $0.005 each). No hardware token, no certificate file: Azure
holds the key and issues a fresh three-day certificate per signing session,
and every signature is timestamped so it outlives that certificate.

Who can get it (Microsoft's quickstart, 2026-05-21): **individual developers
in the USA or Canada**, or **organisations** in the USA, Canada, EU, UK,
Australia, New Zealand, Japan, South Korea, Singapore, Switzerland, Norway or
Israel. An individual's certificate names the person (that is the publisher
Windows shows); an organisation's names the company. Older guidance also
required an organisation to have three years of verifiable history; the
current docs no longer state it and Microsoft has not answered the question
publicly, so treat a young company as uncertain and an individual as certain.
Identity validation takes 1–20 business days for an organisation and often
finishes the same day for an individual (a government ID and a selfie through
AU10TIX).

| Secret | Value |
| --- | --- |
| `AZURE_TENANT_ID` | Microsoft Entra tenant (directory) ID — a GUID |
| `AZURE_CLIENT_ID` | the app registration's Application (client) ID — a GUID |
| `AZURE_CLIENT_SECRET` | the client secret's **Value** (not its Secret ID) |
| `AZURE_SIGNING_ENDPOINT` | the account's region endpoint, e.g. `https://eus.codesigning.azure.net` |
| `AZURE_SIGNING_ACCOUNT` | the Artifact Signing account name |
| `AZURE_SIGNING_PROFILE` | the certificate profile name (a **Public Trust** profile) |

The app registration needs the **Artifact Signing Certificate Profile Signer**
role on the account (Access control (IAM) on the account). Without it every
signature is a 403.

All six or none. `configure-signing.mjs` fails the build, naming what is
missing, if only some are set — a misspelt secret used to mean a quietly
unsigned build. It also catches the two classic paste mistakes: the secret's ID
instead of its value, and a region name instead of the endpoint URL.

What the workflow does with them, on the Windows leg only:

1. `configure-signing.mjs` writes `bundle.windows.signCommand` as
   `artifact-signing-cli -e <endpoint> -a <account> -c <profile> -d Lobstack %1`
   — the route Tauri documents. The three credentials stay in the environment;
   none is ever written to `tauri.conf.json`.
2. It installs `artifact-signing-cli` (pinned, `cargo install --locked`), which
   fetches Microsoft's signing dlib from NuGet and drives the runner's
   `signtool` and Azure CLI.
3. It **signs one throwaway file before the build**. A wrong secret, a missing
   role, a wrong region or an unfinished identity validation fails there in
   seconds, with Azure's message, instead of in the NSIS step fifteen minutes
   later. The log shows `test signature: Valid, CN=…`.
4. Tauri runs the command on the app binary, the installer and the
   uninstaller.

The client secret expires (the portal's maximum is 24 months). Put the date in
a calendar; an expired secret fails at step 3 with an `AADSTS7000222` error.

**2. An exportable certificate (`.pfx`)** from a traditional CA — still
supported, though CAs now issue new OV/EV certificates only on hardware tokens
or in cloud HSMs, so this mostly covers an existing certificate.

| Secret | Value |
| --- | --- |
| `WINDOWS_CERTIFICATE` | the `.pfx`, base64-encoded. Imported into the runner's user certificate store; its thumbprint is written to `bundle.windows.certificateThumbprint`. |
| `WINDOWS_CERTIFICATE_PASSWORD` | its password |
| `WINDOWS_TIMESTAMP_URL` | optional; default `http://timestamp.digicert.com`. A signature without a timestamp dies with the certificate. |

**3. Anything else: `WINDOWS_SIGN_COMMAND`.** A command Tauri runs once per
file with `%1` as the path — any issuer's cloud-HSM CLI. Written verbatim to
`bundle.windows.signCommand` and never printed. It wins over both of the above,
so a different issuer can be tried without deleting the Azure secrets.

**SmartScreen reputation.** No signing route makes the warning vanish on day
one any more — Microsoft removed EV's instant reputation in 2024, and Artifact
Signing does not claim it either. Reputation builds on the *publisher
identity* as signed downloads accumulate, and carries over to later releases
signed with the same identity. Expect the warning for the first releases, with
"Publisher: <your name>" instead of "Unknown publisher", fading with downloads.

Tauri v2 signs Windows builds **only** from those two `bundle.windows` fields.
An earlier version of the workflow exported a certificate path in an
environment variable, which Tauri v2 does not read — `verify.mjs --phase=shell`
now checks the workflow does not regress to that.

### macOS — not a warning, a refusal

An unsigned, un-notarized `.dmg` downloaded from the internet does not warn on
current macOS. It says the app is damaged, or that Apple could not verify it,
and the only way through is System Settings → Privacy & Security → *Open
Anyway* (macOS 15 removed the right-click → Open shortcut). As far as most
users are concerned you shipped a broken file.

You need an Apple Developer Program membership ($99/year). An **individual**
membership works: the certificate then reads `Developer ID Application: <your
legal name> (TEAMID)`, and that name is what macOS shows. An organisation
membership (which needs a D-U-N-S number) shows the company name instead. Only
the **Account Holder** can create a **Developer ID Application** certificate.

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | the Developer ID Application `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | its password |
| `APPLE_SIGNING_IDENTITY` | exactly as `security find-identity -v -p codesigning` prints it, e.g. `Developer ID Application: Your Name (TEAMID)` |

And notarization credentials, one of:

| Option | Secrets |
| --- | --- |
| App Store Connect API key (recommended: not tied to a person's password) | `APPLE_API_KEY` (key ID), `APPLE_API_ISSUER` (issuer ID), `APPLE_API_KEY_P8` (the `.p8`, base64-encoded). A Team key with **Developer** access is enough. |
| Apple ID | `APPLE_ID`, `APPLE_PASSWORD` (an **app-specific password**, not the account password), `APPLE_TEAM_ID` |

What the workflow does with them:

1. Imports the certificate into a throwaway keychain.
2. **Signs the bundled daemon** (`scripts/sign-macos-resources.mjs`). Tauri
   signs the app, its frameworks and sidecars, and nothing in
   `bundle.resources` — but our daemon lives there: a Node runtime,
   better-sqlite3's and node-pty's native addons, and `spawn-helper`. The notary
   service rejects an app with any unsigned Mach-O inside, so each is signed
   with the hardened runtime and a timestamp, executables with
   `daemon.entitlements.plist` (V8's JIT; loading addons nobody on the team
   signed).
3. Tauri signs the app with the hardened runtime and `Entitlements.plist`
   (`com.apple.security.device.audio-input` — under the hardened runtime the
   microphone is an entitlement, and without it the mic button gets nothing),
   then notarizes and staples the `.app`. Usually a few minutes; a team's first
   submissions can take much longer.
4. Notarizes and staples the `.dmg` as well. Tauri signs the disk image but does
   not notarize it; Gatekeeper accepts that, but stapling it too leaves nothing
   for a Mac to object to, online or off.

Signed without notarization is reported — by `configure-signing.mjs`,
`verify-release.mjs` and the app — as *not* signed, because Gatekeeper treats
it the same way.

**When it fails**, the usual causes:

- `failed to sign app` / "no identity found": `APPLE_SIGNING_IDENTITY` does not
  match the certificate character for character (copy it from
  `security find-identity`), or the `.p12` was exported without its private
  key (export the *certificate with its key* from My Certificates).
- `security: SecKeychainItemImport: MAC verification failed`: wrong
  `APPLE_CERTIFICATE_PASSWORD`, or a `.p12` made by OpenSSL 3 without
  `-legacy`.
- Notarization `Invalid`: the log printed under the build names each file. "The
  binary is not signed with a valid Developer ID certificate" or "does not have
  the hardened runtime enabled" on something under `Resources/daemon` means the
  daemon-signing step did not run or a new native file appeared that it missed.
- `HTTP 401` from notarytool: the API key was revoked, or the Apple ID needs a
  fresh app-specific password (they are revoked when the Apple ID password
  changes).

### Linux

AppImage and `.deb` are not code-signed by this pipeline, and no desktop Linux
refuses to run them for it; the app shows no notice there.

---

## How to tell whether it worked

`scripts/verify-release.mjs` runs at the end of every build and prints each
artifact with its actual signing status — asked of the operating system, not
inferred from whether a secret happened to be present. Those are two different
claims and only the second one matters to a user.

It distinguishes the cases that catch people out:

- On macOS, *signed* and *notarized* are not the same thing, and only the second
  gets a downloaded app past Gatekeeper. It asks whether the app carries a
  stapled ticket and is accepted to run, and whether the disk image is accepted
  to open. Signed but not notarized is reported as a failure in waiting.
- On Windows, it names the publisher, says when the signature came from Azure
  Artifact Signing, and reports a signature **without a timestamp** as unsigned
  — an Artifact Signing certificate lives three days, so an untimestamped
  installer would pass on the runner and fail everywhere by the weekend.

The lines to look for on a signed run:

    ✓ nsis/Lobstack_0.12.0_x64-setup.exe  …  Authenticode valid · Your Name via Azure Artifact Signing · timestamped
    ✓ dmg/Lobstack_0.12.0_aarch64.dmg     …  signed and notarized · app and disk image stapled

And on a Mac, from a downloaded copy:

```bash
spctl -a -vv -t open --context context:primary-signature Lobstack_*.dmg   # accepted, source=Notarized Developer ID
xcrun stapler validate Lobstack_*.dmg                                      # The validate action worked!
spctl -a -vv /Applications/Lobstack.app                                    # accepted, source=Notarized Developer ID
codesign -dv --verbose=2 /Applications/Lobstack.app 2>&1 | grep -E 'Authority|TeamIdentifier|flags'
```

It does not fail on unsigned artifacts, because shipping unsigned is a
legitimate decision early on. Pass `--require-signed` when it stops being one.

---

## Before the first real release

- [ ] Generate the updater keypair and store the private half somewhere durable
- [ ] Apple: Developer ID Application certificate + notarization credentials
      (same day once the membership is active)
- [ ] Windows: Azure Artifact Signing account and identity validation — the
      long pole, and it blocks nothing else, so start it early
- [x] Decide where the manifest and the artifacts live — the artifacts stay on
      the GitHub release, and `lobstack.ai` serves both the manifest and the
      bytes because this repository is private
- [ ] Set `HARNESS_UPDATE_ENDPOINT` to the value in the table above, and check
      the build log says `updater: configured` rather than `not configured`
- [ ] Install a build on a machine that has never had the workspace on it
- [ ] Install it on a *second* machine, and then update it from the first
      version to the second — an update path nobody has walked is not a
      feature, it is a hypothesis
