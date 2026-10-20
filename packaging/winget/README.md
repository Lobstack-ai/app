# Lobstack on winget

These are the Windows Package Manager manifests for Lobstack. Once they are
merged into [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs),
anyone on Windows can run:

```powershell
winget install Lobstack.Lobstack
```

Tracking issue: #156.

## What is here

```
manifests/l/Lobstack/Lobstack/0.11.13/
  Lobstack.Lobstack.yaml                 version manifest
  Lobstack.Lobstack.installer.yaml       the installer, its hash, scope, switches
  Lobstack.Lobstack.locale.en-US.yaml    name, publisher, description, links
```

The folder path is the same one winget-pkgs uses, so it can be copied over as is.
The files use manifest schema 1.10.0. They pass a JSON Schema check against
`microsoft/winget-cli/schemas/JSON/manifests/v1.10.0`.

Facts the manifests depend on:

| Field | Value | Where it comes from |
|---|---|---|
| Installer | `Lobstack_0.11.13_x64-setup.exe` (NSIS), 42,560,424 bytes | GitHub release v0.11.13 |
| InstallerSha256 | `91F271666317ACD88AAC33C35961DC38D069D90ECEA70246DED335A138C1A6D2` | `sha256sum` of the GitHub release asset. Check the lobstack.ai download gives the same hash before submitting |
| Scope | `user` | `bundle.windows.nsis.installMode: "currentUser"` in `apps/desktop/src-tauri/tauri.conf.json` |
| ProductCode | `Lobstack` | Tauri's NSIS template writes the uninstall key `...\Uninstall\${PRODUCTNAME}`. `productName` is `Lobstack` |
| Publisher | `Brandon Crenshaw` | The Authenticode signer (Azure Artifact Signing). Apps & Features shows `Lobstack` (`bundle.publisher`), so `AppsAndFeaturesEntries` records that |
| License | `Proprietary` | `LICENSE`: all rights reserved. Use of the app is covered by the Terms of Service, so `LicenseUrl` points at /terms |

### Why the installer URL is lobstack.ai, not GitHub

`Lobstack-ai/app` is private. A release asset URL returns 404 to anyone
without a token, and that includes winget. So `InstallerUrl` is the site's
download route, pinned to the exact release and file:

```
https://www.lobstack.ai/api/download/app?platform=windows&version=0.11.13&asset=Lobstack_0.11.13_x64-setup.exe&utm_source=winget
```

`version=` resolves that one published release (never a draft), so the URL keeps
serving the same bytes, and the same SHA-256, after newer releases ship. Without
it the route serves the newest release, and every older manifest's hash would
stop matching. `utm_source=winget` counts the installs in the download funnel.

Older versions submitted before the repository rename may use
`/api/download/lob-bot`, the route's former name. The site keeps that path as the
same handler, so those manifests keep working; the checked-in manifest and new
submissions use `/api/download/app`.

The same is true of the other links. `LicenseUrl`, `ReleaseNotesUrl` and
`PublisherSupportUrl` point at lobstack.ai (`/terms`, `/docs/changelog`,
`/docs/support`), not at GitHub, because the GitHub pages are 404 for the public.

## Check it locally (Windows)

```powershell
winget settings --enable LocalManifestFiles     # once, from an admin prompt
winget validate --manifest packaging\winget\manifests\l\Lobstack\Lobstack\0.11.13
```

To test an actual install without touching your own machine, open **Windows
Sandbox**, copy the folder in, and run:

```powershell
winget install --manifest .\0.11.13
```

Lobstack should install silently and appear in Apps & Features as "Lobstack".
Then `winget list Lobstack` should match it to `Lobstack.Lobstack`.

## Submit the first version (Brandon does this)

You need a GitHub personal access token with `public_repo` scope. Use either
option.

**Option 1: wingetcreate (from Windows)**

```powershell
winget install Microsoft.WingetCreate
wingetcreate submit --token <PAT> packaging\winget\manifests\l\Lobstack\Lobstack\0.11.13
```

It forks winget-pkgs under your account, pushes a branch and opens the PR.

**Option 2: by hand**

1. Fork [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs).
2. Copy this repo's `packaging/winget/manifests/l/Lobstack/Lobstack/0.11.13/`
   to `manifests/l/Lobstack/Lobstack/0.11.13/` in the fork.
3. Open a PR against `microsoft/winget-pkgs` `master`. Fill in the template.

Either way, the winget-pkgs bots then download the installer, check the hash,
install it in a VM and scan it. A new package also gets a human review. Watch
the PR for labels like `Needs-Author-Feedback`. If a check fails, fix it by
pushing to the same PR branch.

## Later versions

After the first PR is merged, an update only needs the new URL. wingetcreate
copies everything else from the version already in winget-pkgs:

```powershell
wingetcreate update Lobstack.Lobstack --version 0.11.12 `
  --urls "https://www.lobstack.ai/api/download/app?platform=windows&version=0.11.12&asset=Lobstack_0.11.12_x64-setup.exe&utm_source=winget|x64" `
  --submit --token <PAT>
```

`.github/workflows/winget.yml` runs that same command on `windows-latest`. It only
runs when started by hand (Actions, then winget, then Run workflow, with the
tag), and it needs a `WINGET_TOKEN` repository secret holding the PAT. **Do not
use it until the first submission is merged.** `wingetcreate update` needs an
existing package to update. Run it any time after the release is published.

For automatic updates, add the same `WINGET_TOKEN` secret and set the repository
variable `WINGET_PACKAGE_READY=true` after the initial package is merged. The
stable-release workflow then submits each subsequent version automatically.

You do not need to update the copies in this folder for each release. They are
the record of the first submission.
