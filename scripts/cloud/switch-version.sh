#!/usr/bin/env bash
#
# Move a cloud computer to another version of the app, and back if it doesn't work.
#
#   switch-version.sh <root> <version>
#
#   <root>/versions/<version>/   one folder per version, never changed once there
#   <root>/current               a link to the one in use
#   <root>/data                  the person's: agents, files, settings
#
# WHY NOT RESTORE A SNAPSHOT. Proven on Fly, 2026-12-29: going back to a
# snapshot of the disk also erased a file saved after it. So going back is
# moving the link back, and nothing in data/ is touched except the databases.
#
# THE DATABASES are copied while the app is stopped, because a new version may
# change their shape before it turns out not to work, and the old one could not
# read them then. They are put back only if the switch fails, when the app has
# served nobody since the copy. The files people made are never copied or put back.
#
# STOP_CMD and START_CMD stop and start the app. HEALTH_URL must answer, and
# keep answering for HOLD_SECONDS, within WAIT_SECONDS.
# Exit: 0 switched, 1 went back and the old version works, 2 neither works,
# 3 the app would not stop, so nothing was changed.
set -euo pipefail

root=${1:?root}; version=${2:?version}
[[ $version =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "not a version: $version" >&2; exit 64; }
: "${STOP_CMD:?}" "${START_CMD:?}"
health=${HEALTH_URL:-http://127.0.0.1:8787/healthz}
wait_s=${WAIT_SECONDS:-60}; hold_s=${HOLD_SECONDS:-10}

new=$root/versions/$version
[[ -d $new ]] || { echo "no such version: $new" >&2; exit 64; }
old=$(readlink "$root/current") || { echo "nothing is in use yet" >&2; exit 64; }
[[ $old != "$new" ]] || { echo "already on $version"; exit 0; }

exec 9>"$root/.switching"; flock -n 9 || { echo "another switch is running" >&2; exit 75; }

point() { ln -sfn "$1" "$root/current.new" && mv -Tf "$root/current.new" "$root/current"; }

# Answering, and still answering hold_s later: a version that starts and then falls over is not working.
works() {
  local end=$((SECONDS + wait_s)) since=
  while ((SECONDS < end)); do
    if curl -fsS -m 2 -o /dev/null "$health" 2>/dev/null; then
      since=${since:-$SECONDS}; ((SECONDS - since >= hold_s)) && return 0
    else since=; fi
    sleep 0.5
  done
  return 1
}

# Really stopped. Fly queues a stop and answers at once, so a start straight
# after it cancels it: the first try of this script "switched" while the old
# version went on answering. Gone means nothing answers AND nothing has a
# database open, or the copy below could be of one still being written. And for
# three seconds: one that keeps falling over is gone between two falls.
stop_app() {
  $STOP_CMD || true
  local end=$((SECONDS + wait_s)) since=
  while ((SECONDS < end)); do
    if ! curl -fsS -m 2 -o /dev/null "$health" 2>/dev/null && ! databases_open; then
      since=${since:-$SECONDS}; ((SECONDS - since >= 3)) && return 0
    else since=; fi
    sleep 0.5
  done
  return 1
}
databases_open() { find /proc/[0-9]*/fd -maxdepth 1 -lname "$(readlink -f "$root/data")/*.db*" 2>/dev/null | grep -q .; }

databases() { (cd "$root/data" && find . -type f \( -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' \) -print0); }

saved=$root/before-switch
if ! stop_app; then
  echo "the app would not stop, so nothing was changed" >&2
  $START_CMD || true; exit 3
fi
rm -rf "$saved.tmp" "$saved"; mkdir -p "$saved.tmp"
databases | (cd "$root/data" && xargs -0 -r cp -p --parents -t "$saved.tmp")
mv "$saved.tmp" "$saved"

point "$new"; $START_CMD || true
if works; then echo "switched to $version"; exit 0; fi

echo "$version did not work; going back to $(basename "$old")" >&2
stop_app || { echo "$version would not stop; its databases were left as they are" >&2; exit 2; }
databases | (cd "$root/data" && xargs -0 -r rm -f)
# File by file, never the folder. With no databases yet, the saved folder is
# still root's, and copying it over data/ gave data/ to root (the starting
# computer, 2026-12-30).
(cd "$saved" && find . -type f -print0 | xargs -0 -r cp -p --parents -t "$root/data")
point "$old"; $START_CMD || true
if works; then echo "back on $(basename "$old")" >&2; exit 1; fi
echo "neither version works" >&2; exit 2
