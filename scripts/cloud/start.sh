#!/bin/bash
#
# Root, for as long as this file. Started by run.sh, which says why.
set -euo pipefail
export PUBLIC_URL=${1:?} ALARM_URL=${2:?} OWNER=${LOBSTACK_USER:-sprite} ROOT=/opt/lobstack
read -r TOKEN ALARM_KEY; export TOKEN ALARM_KEY

# --propagation private: the mount below is seen by the app and nothing else.
exec /usr/bin/unshare --mount --propagation private /bin/bash -c '
  set -euo pipefail
  mount -t proc proc /proc
  home=$(getent passwd "$OWNER" | cut -d: -f6)
  now=$(readlink -f "$ROOT/current")
  cd "$now/daemon"
  # Every program the app looks for comes from a folder only root can change:
  # agents can write in the home, and would otherwise be able to leave one there.
  # In the environment, never as arguments, which anyone on the computer can read.
  export HOME="$home" USER="$OWNER" LOGNAME="$OWNER" SHELL=/bin/bash LANG=C.UTF-8 npm_config_prefix="$home/.local" \
    PATH="$now/daemon/runtime/bin:/usr/local/share/mise/installs/python/3.14/bin:/usr/local/bin:/usr/bin:/bin" \
    HARNESS_AUTOSTART=1 HARNESS_RESOURCES="$now/daemon" HARNESS_UI_DIR="$now/ui" HARNESS_DATA_DIR="$ROOT/data" \
    HARNESS_HOST=0.0.0.0 HARNESS_PORT=8787 HARNESS_PUBLIC_URL="$PUBLIC_URL" HARNESS_TOKEN="$TOKEN" \
    HARNESS_BROWSER_EXECUTABLE=/usr/bin/google-chrome \
    LOBSTACK_CLOUD_ALARM_URL="$ALARM_URL" LOBSTACK_CLOUD_ALARM_KEY="$ALARM_KEY"
  # Only on a computer for trying things: the engine that calls no model.
  if [[ -f $ROOT/engine ]]; then HARNESS_ENGINE=$(cat "$ROOT/engine"); export HARNESS_ENGINE; fi
  unset TOKEN ALARM_KEY PUBLIC_URL ALARM_URL
  owner=$OWNER; unset OWNER ROOT ${!SUDO_*}
  # --disable-sigusr1: that signal opens Node to a debugger, and with it the keys (as the desktop app does).
  exec /usr/bin/setpriv --reuid="$owner" --regid="$owner" --init-groups --inh-caps=-all --no-new-privs \
    "$now/daemon/runtime/bin/node" --disable-sigusr1 daemon.mjs
'
