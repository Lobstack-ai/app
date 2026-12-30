#!/bin/bash
#
# Move this cloud computer to a version of the app: fetch, check the signature,
# switch, and go back by itself if it does not work (switch-version.sh).
#
#   update.sh <version>
#
# Exit, as Control reads it: 0 on that version, 1 went back to the old one,
# 3 worth trying again, anything else is a no.
set -euo pipefail
version=${1:?version}
[[ $version =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] || { echo "not a version: $version" >&2; exit 64; }
[[ $EUID -eq 0 ]] || exec sudo -n /opt/lobstack/update.sh "$version"
export PATH=/.sprite/bin:/usr/sbin:/usr/bin:/sbin:/bin
root=/opt/lobstack
from=$(cat "$root/releases" 2>/dev/null || echo https://github.com/Lobstack-ai/app/releases/download/cloud-v%s)
from=${from//%s/$version}; file=lobstackos-cloud-$version.tar.gz

exec 8>"$root/.updating"; flock -n 8 || { echo "another update is running" >&2; exit 3; }
if [[ ! -d $root/versions/$version ]]; then
  t=$(mktemp -d "$root/.incoming.XXXXXX"); trap 'rm -rf "$t"' EXIT
  for f in "$file" "$file.sig"; do
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 --max-filesize 1500000000 -m 500 -o "$t/$f" "$from/$f" || { echo "could not fetch $f" >&2; exit 3; }
  done
  # Before anything in it is opened.
  openssl pkeyutl -verify -rawin -pubin -inkey "$root/release.pub" -in "$t/$file" -sigfile "$t/$file.sig" >/dev/null || { echo "$file is not signed by Lobstack" >&2; exit 65; }
  mkdir "$t/x"; tar -xzf "$t/$file" -C "$t/x" --no-same-owner
  # A good signature on an older file under a newer name is still the older file.
  [[ $(cat "$t/x/$version/VERSION") == "$version" ]] || { echo "$file holds another version" >&2; exit 65; }
  chmod -R go-w "$t/x/$version"; mkdir -p "$root/versions"; mv -T "$t/x/$version" "$root/versions/$version"
  rm -rf "$t"; trap - EXIT
fi

if [[ ! -e $root/current ]]; then ln -s "$root/versions/$version" "$root/current"; echo "first version: $version"; exit 0; fi
code=0
STOP_CMD="sprite-env services stop lobstackos" START_CMD="sprite-env services start lobstackos" \
  HEALTH_URL=http://127.0.0.1:8787/healthz "$root/switch-version.sh" "$root" "$version" || code=$?
# The one in use and the one before it are kept.
now=$(basename "$(readlink "$root/current")")
ls -1t "$root/versions" | { grep -vxF -e "$now" -e "$version" || true; } | tail -n +2 | while read -r old; do rm -rf "${root:?}/versions/$old"; done
exit "$code"
