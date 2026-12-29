#!/usr/bin/env node
// Writes the three winget manifests for one published release.
//
//   node packaging/winget/make.mjs 0.13.0 [out]     (out defaults to winget-manifests)
//
// The installer's address and checksum come from the release itself, so there is
// nothing to copy by hand and nothing that can go stale in this folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const version = (process.argv[2] ?? '').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Which version? node packaging/winget/make.mjs 0.13.0');
  process.exit(1);
}
const headers = { accept: 'application/vnd.github+json', 'user-agent': 'lobstack-winget', ...(process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) };
const res = await fetch(`https://api.github.com/repos/Lobstack-ai/app/releases/tags/v${version}`, { headers });
if (!res.ok) throw new Error(`There is no published release v${version} (${res.status})`);
const release = await res.json();
if (release.draft || release.prerelease) throw new Error(`v${version} is not a stable release anyone can download yet`);
const name = `Lobstack_${version}_x64-setup.exe`;
const asset = release.assets.find((a) => a.name === name);
const sha = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
if (!sha) throw new Error(`v${version} has no ${name} with a checksum`);

const SCHEMA = '1.12.0';
const file = (kind, body) => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${kind}.${SCHEMA}.schema.json\n\nPackageIdentifier: Lobstack.Lobstack\nPackageVersion: ${version}\n${body.trim()}\nManifestType: ${kind}\nManifestVersion: ${SCHEMA}\n`;

const files = {
  'Lobstack.Lobstack.yaml': file('version', 'DefaultLocale: en-US'),
  'Lobstack.Lobstack.installer.yaml': file(
    'installer',
    `
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
UpgradeBehavior: install
ProductCode: Lobstack
ReleaseDate: ${release.published_at.slice(0, 10)}
AppsAndFeaturesEntries:
- DisplayName: Lobstack
  Publisher: Lobstack
  ProductCode: Lobstack
Installers:
- Architecture: x64
  InstallerUrl: ${asset.browser_download_url}
  InstallerSha256: ${sha.toUpperCase()}`,
  ),
  'Lobstack.Lobstack.locale.en-US.yaml': file(
    'defaultLocale',
    `
PackageLocale: en-US
Publisher: Lobstack
PublisherUrl: https://www.lobstack.ai
PublisherSupportUrl: https://www.lobstack.ai/docs/support
PrivacyUrl: https://www.lobstack.ai/privacy
PackageName: Lobstack
PackageUrl: https://www.lobstack.ai/download
License: Apache-2.0
LicenseUrl: https://github.com/Lobstack-ai/app/blob/main/LICENSE
Copyright: Copyright (c) 2026 Lobstack
ShortDescription: LobstackOS, a desktop where agents do the work and ask first.
Description: |-
  LobstackOS runs on top of Windows. Agents work in your files, your apps and on the web, and anything permanent waits for your yes. Every job leaves a receipt.
  Use an AI plan you already pay for, your own key, or a model on your computer. It is free and open source, and it updates itself.
Moniker: lobstack
Tags:
- agents
- ai
- desktop
- llm
- open-source
ReleaseNotesUrl: https://github.com/Lobstack-ai/app/releases/tag/v${version}`,
  ),
};
const out = resolve(process.argv[3] ?? 'winget-manifests', 'manifests', 'l', 'Lobstack', 'Lobstack', version);
mkdirSync(out, { recursive: true });
for (const [f, text] of Object.entries(files)) writeFileSync(join(out, f), text);
console.log(out);
