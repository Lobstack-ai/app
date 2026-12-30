#!/bin/bash
#
# The app's service on a cloud computer. The host starts this, as the person's
# user, with the computer's own two keys in its environment.
#
# It goes through root for one thing: a /proc of its own. The host mounts over
# parts of /proc, and a Linux that sees that lets nobody make a new one, which
# is what the agents' room needs (packages/runtime/src/room.ts). start.sh then
# drops root for good. The keys go down a pipe: sudo would show arguments to
# anyone, and drops the environment.
exec sudo -n /opt/lobstack/start.sh "${HARNESS_PUBLIC_URL:?}" "${LOBSTACK_CLOUD_ALARM_URL:?}" <<<"${HARNESS_TOKEN:?} ${LOBSTACK_CLOUD_ALARM_KEY:?}"
