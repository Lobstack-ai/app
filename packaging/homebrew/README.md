# Homebrew

A cask for Lobstack on Apple Silicon Macs, served from Lobstack's own tap.

```sh
brew install --cask lobstack-ai/tap/lobstack
```

## Why a tap, not homebrew-cask

The main `Homebrew/homebrew-cask` repository only takes apps that already meet
its notability bar, and it reviews closed-source submissions from the vendor
strictly. A tap is a repository we own, so there is no review and it ships
today. Move to homebrew-cask later, once Lobstack is well known enough to qualify.

## Set up the tap once

1. Create a public repository **`Lobstack-ai/homebrew-tap`**. Homebrew needs the
   `homebrew-` prefix; users then type `lobstack-ai/tap`.
2. Copy `Casks/lobstack.rb` from this folder to `Casks/lobstack.rb` in it.
3. Check it on a Mac:

```sh
brew tap lobstack-ai/tap
brew audit --cask --strict lobstack-ai/tap/lobstack
brew install --cask lobstack-ai/tap/lobstack
```

After the tap is created, set the repository variable `HOMEBREW_TAP_READY=true`
and add a `TAP_TOKEN` secret that can push to `Lobstack-ai/homebrew-tap`.
The stable-release workflow then downloads the published Apple Silicon artifact,
computes its SHA-256, updates `Casks/lobstack.rb`, and pushes the bump.

## The download

`Lobstack-ai/app` is private, so the cask's `url` is lobstack.ai's download route pinned
with `version=` to one release. That URL keeps serving the same file, so the
`sha256` stays valid after newer releases. Only an Apple Silicon (`aarch64`)
build is published, so the cask says `depends_on arch: :arm64`.

## Each release

The app updates itself (`auto_updates true`), so an installed copy does not
need the cask to move. New installs get whatever version the cask names.
Bump it with each release:

```sh
brew bump-cask-pr --version 0.11.12 lobstack-ai/tap/lobstack
```

Or edit `version` and `sha256` by hand (`shasum -a 256` of the new `.dmg`).
