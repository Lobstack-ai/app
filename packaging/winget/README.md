# Lobstack on winget

So that anyone on Windows can run:

```powershell
winget install Lobstack.Lobstack
```

Tracking issue: #156.

## Where it is

Not there yet. The first request (microsoft/winget-pkgs#456637, for 0.11.13) passed
Microsoft's checks and was closed on 2026-11-05, because nobody had accepted their
contributor agreement. It needs a new request, from an account whose owner accepts it.

## How it works

`make.mjs` writes the three manifests for a published release. The installer's address
and checksum come from the release itself, so nothing is copied by hand:

```sh
node packaging/winget/make.mjs 0.13.0
```

`.github/workflows/winget.yml` writes them, has winget check them, installs Lobstack from
them on a clean Windows, and only then sends them to Microsoft. A pull request that
touches this folder does everything except send.

## The first time (Brandon)

Sending makes a public pull request in your name, and the agreement is yours to accept, so
nobody can do these for you:

1. On github.com, make a classic personal access token with only `public_repo`.
2. In this repository's Settings › Secrets and variables › Actions, add it as
   `WINGET_TOKEN`.
3. In Actions › winget, press **Run workflow** and type the version, such as `0.13.0`.
4. Open the pull request it makes in microsoft/winget-pkgs. A bot asks about the
   contributor agreement. Read it, and answer the way the bot says if you accept it. Do it
   the same day: that is what the first request was closed over.
5. A person at Microsoft reviews a new package. That can take some days.
6. Once it is merged, add the repository **variable** `WINGET_PACKAGE_READY` = `true`.
   Every stable release after that is sent by itself.
