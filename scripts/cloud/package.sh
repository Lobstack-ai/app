#!/usr/bin/env bash
#
# One version of the app for cloud computers, as one signed file.
#
#   scripts/cloud/package.sh <out folder>        (Linux x64, after `pnpm install`)
#
#   lobstackos-cloud-<version>.tar.gz       daemon/ (the daemon, its Node, its modules) and ui/
#   lobstackos-cloud-<version>.tar.gz.sig   Ed25519 over the whole file, when CLOUD_SIGNING_KEY names a key
#
# What is in it is what the desktop app ships (package-daemon.mjs), with the
# client beside it. A cloud computer takes a file only with a good signature.
set -euo pipefail
out=$(mkdir -p "${1:?out folder}" && cd "$1" && pwd); cd "$(dirname "$0")/../.."
[[ $(uname -s)-$(uname -m) == Linux-x86_64 ]] || { echo "package this on Linux x64: cloud computers are" >&2; exit 64; }
version=${CLOUD_VERSION:-$(node -p "require('./package.json').version")}
name=lobstackos-cloud-$version; t=$(mktemp -d); trap 'rm -rf "$t"' EXIT

pnpm --filter @harness/ui build
node scripts/package-daemon.mjs
mkdir -p "$t/$version"
cp -a apps/desktop/src-tauri/resources/daemon "$t/$version/daemon"
cp -a packages/ui/dist "$t/$version/ui"
echo "$version" >"$t/$version/VERSION"
# Owned by root and dated alike, so the same source makes the same file.
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git log -1 --format=%ct)" -C "$t" -cf - "$version" | gzip -n >"$out/$name.tar.gz"
if [[ -n ${CLOUD_SIGNING_KEY:-} ]]; then openssl pkeyutl -sign -rawin -inkey "$CLOUD_SIGNING_KEY" -in "$out/$name.tar.gz" -out "$out/$name.tar.gz.sig"; fi
ls -l "$out" | awk '{print $5, $9}'
