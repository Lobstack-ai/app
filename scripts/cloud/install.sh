#!/bin/bash
#
# Make a new Sprite into the template every cloud computer is copied from. Run
# once on it, as root, with release.pub beside this file; then take a snapshot.
#
#   sudo ./install.sh <version>
#
# Nothing of anyone's is in the template: the service, and with it the
# computer's own keys, is made by Control on each copy.
set -euo pipefail
version=${1:?version}; here=$(cd "$(dirname "$0")" && pwd); owner=${LOBSTACK_USER:-sprite}
[[ $EUID -eq 0 ]] || { echo "run this as root" >&2; exit 64; }
[[ -s $here/release.pub ]] || { echo "release.pub is missing" >&2; exit 64; }
export DEBIAN_FRONTEND=noninteractive
while pgrep -x 'apt-get|dpkg' >/dev/null; do sleep 1; done
dpkg --configure -a
command -v bwrap >/dev/null && command -v google-chrome >/dev/null || {
  curl -fsSL --proto '=https' https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -o /tmp/chrome.deb
  apt-get update -qq; apt-get install -y -qq bubblewrap fonts-liberation fonts-noto-color-emoji /tmp/chrome.deb; rm -f /tmp/chrome.deb
}
install -d -m 755 /opt/lobstack /opt/lobstack/versions
install -d -m 700 -o "$owner" -g "$owner" /opt/lobstack/data
for f in run.sh start.sh update.sh switch-version.sh; do install -m 755 "$here/$f" "/opt/lobstack/$f"; done
install -m 644 "$here/release.pub" /opt/lobstack/release.pub
[[ -f $here/releases ]] && install -m 644 "$here/releases" /opt/lobstack/releases
/opt/lobstack/update.sh "$version"
echo "ready for a snapshot: $version"
