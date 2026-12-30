# Trademarks

The code in this repository is open source under the
[Apache License 2.0](./LICENSE). The name and the logo are not. Apache-2.0
says so itself (section 6): it grants no permission to use the licensor's
trade names, trademarks or product names. This page says what that means in
practice.

## What's covered

- the name **Lobstack**, alone or in other names (Lobstack app, Lob Bot);
- the **Lobstack symbol** (three ribbons rising from one base) and the
  **Lobstack wordmark**, on their own or together, flat or in glass, in any
  colour or size;
- the earlier **L mark**, which the app used through version 0.11.32;
- the app icons and installer art: `apps/desktop/src-tauri/icons/`,
  `apps/desktop/src-tauri/installer/`, `apps/mobile/src-tauri/icons/`,
  `packages/ui/public/icon.png`, `packages/ui/public/brand/`,
  `docs/readme/banner-*.png`, `packages/ui/public/desktop/drift*`, and the art `scripts/render-brand-art.mjs`
  renders.

These files are in the repository so that the official app builds from it.
Being in the repository doesn't license them.

## What's fine without asking

- **Saying what your work is.** "Based on Lobstack", "a fork of Lobstack",
  "compatible with Lobstack", "works with the Lobstack Gateway", "a plugin for
  Lobstack". Use the plain name in text, not the logo.
- **Talking about Lobstack.** Articles, reviews, tutorials, videos and talks,
  including screenshots of the unmodified app.
- **Building from this repository for yourself or your team**, unchanged,
  with the official name and icons, as long as you don't distribute it to
  others as if it came from us.
- **Linking to us** with the name, for example on a "built with" page.

## What a fork that you distribute has to change

If you ship your own build to other people, it must not look like the official
app. Change:

1. **The name.** `displayName`, `shortName`, `windowTitle` and `tagline` in
   `product.config.json`. Pick a name that isn't confusingly similar to
   Lobstack.
2. **The bundle id.** `bundleIdentifier` in `product.config.json`. A different
   id also keeps your app from being taken for an update to ours. Then run
   `node scripts/sync-product.mjs`, which writes the name and id into
   `tauri.conf.json`.
3. **The icons and installer art** listed above. Replace the sources in
   `apps/desktop/src-tauri/icons/source/` and run `scripts/gen-app-icons.mjs`
   to regenerate the icon set from them, then `scripts/render-brand-art.mjs`
   for the installer. Replace the symbol inside the app too:
   `packages/ui/public/desktop/drift.svg` and the `drift-*.webp` wallpapers.
4. **Support and service URLs.** `supportUrl`, `oauthRelay`, `reportUrl` and
   `funnelUrl` in `product.config.json`: point them at your own services, or
   remove them (each field's comment says what removing it does). The app's
   Lobstack Gateway default can be changed with `LOBSTACK_BASE_URL`. You don't
   have to remove the Gateway option: using Lobstack's services from your fork
   is fine, under their terms, as long as it's clear your app isn't ours.
5. **Update signing.** Don't ship our updater endpoint or public key. A build
   without `TAURI_UPDATER_PUBKEY` and `HARNESS_UPDATE_ENDPOINT` has no updater,
   which is the right starting point.

The `dataDirName` field (`LobstackOS`) names the data folder on disk and
`credentialName` the entry in the system credential store. Change both, so your
app has its own.

## What needs permission

- using the Lobstack name, symbol or wordmark as, or in, the name or logo of your
  product, company, domain or social account;
- selling or distributing a build that still carries the Lobstack name or icons;
- anything that suggests Lobstack made, endorses or supports your product when
  it doesn't.

Ask at hello@lobstack.ai. We're happy to talk.

## Other people's marks

The service logos in `scripts/brand-svgs/` and the icon sets the app uses
belong to their owners. The app uses them only to name the service a connector
connects to, or the product a runtime runs (`packages/ui/src/lib/runtimeMarks.ts`). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
"GitHub" and "Copilot" are GitHub's trademarks. "Hermes Agent" and its icon
are Nous Research's.
