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
manifests/l/Lobstack/Lobstack/0.11.11/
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
| Installer | `Lobstack_0.11.11_x64-setup.exe` (NSIS), 42,408,600 bytes | GitHub release v0.11.11 |
| InstallerSha256 | `767370802DB8DD88C2001E06E5211560440D951BDCB28E8FB9D59B58693E7B76` | `sha256sum` of the release asset and of the lobstack.ai download (they match) |
| Scope | `user` | `bundle.windows.nsis.installMode: "currentUser"` in `apps/desktop/src-tauri/tauri.conf.json` |
| ProductCode | `Lobstack` | Tauri's NSIS template writes the uninstall key `...\Uninstall\${PRODUCTNAME}`. `productName` is `Lobstack` |
| Publisher | `Brandon Crenshaw` | The Authenticode signer (Azure Artifact Signing). Apps & Features shows `Lobstack` (`bundle.publisher`), so `AppsAndFeaturesEntries` records that |
| License | `Proprietary` | `LICENSE`: all rights reserved. Use of the app is covered by the Terms of Service, so `LicenseUrl` points at /terms |

### Why the installer URL is lobstack.ai, not GitHub

`Lobstack-ai/lob-bot` is private. A release asset URL returns 404 to anyone
without a token, and that includes winget. So `InstallerUrl` is the site's
download route, pinned to the exact file:

```
https://www.lobstack.ai/api/download/lob-bot?platform=windows&asset=Lobstack_0.11.11_x64-setup.exe
```

The route has a limit: **it only serves assets from the current published
release.** When 0.11.12 ships, this 0.11.11 URL starts returning 404. That is
fine as long as every new release is submitted to winget, because winget installs
the newest manifest. It also means a version should be submitted *while it is
the current release*. Two ways to remove the limit later: make the repo public,
or let the route serve any published tag.

The same is true of the other links. `LicenseUrl`, `ReleaseNotesUrl` and
`PublisherSupportUrl` point at lobstack.ai (`/terms`, `/docs/changelog`,
`/docs/support`), not at GitHub, because the GitHub pages are 404 for the public.

## Check it locally (Windows)

```powershell
winget settings --enable LocalManifestFiles     # once, from an admin prompt
winget validate --manifest packaging\winget\manifests\l\Lobstack\Lobstack\0.11.11
```

To test an actual install without touching your own machine, open **Windows
Sandbox**, copy the folder in, and run:

```powershell
winget install --manifest .\0.11.11
```

Lobstack should install silently and appear in Apps & Features as "Lobstack".
Then `winget list Lobstack` should match it to `Lobstack.Lobstack`.

## Submit the first version (Brandon does this)

You need a GitHub personal access token with `public_repo` scope. Use either
option.

**Option 1: wingetcreate (from Windows)**

```powershell
winget install Microsoft.WingetCreate
wingetcreate submit --token <PAT> packaging\winget\manifests\l\Lobstack\Lobstack\0.11.11
```

It forks winget-pkgs under your account, pushes a branch and opens the PR.

**Option 2: by hand**

1. Fork [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs).
2. Copy this repo's `packaging/winget/manifests/l/Lobstack/Lobstack/0.11.11/`
   to `manifests/l/Lobstack/Lobstack/0.11.11/` in the fork.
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
  --urls "https://www.lobstack.ai/api/download/lob-bot?platform=windows&asset=Lobstack_0.11.12_x64-setup.exe|x64" `
  --submit --token <PAT>
```

`.github/workflows/winget.yml` runs that same command on `windows-latest`. It only
runs when started by hand (Actions, then winget, then Run workflow, with the
tag), and it needs a `WINGET_TOKEN` repository secret holding the PAT. **Do not
use it until the first submission is merged.** `wingetcreate update` needs an
existing package to update. Run it after the release is published, while it is
the current release, because the download route serves only that one.

You do not need to update the copies in this folder for each release. They are
the record of the first submission.
