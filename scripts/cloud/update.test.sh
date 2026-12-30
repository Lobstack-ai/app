#!/usr/bin/env bash
# update.sh: what it takes and what it refuses. Run: scripts/cloud/update.test.sh
# The real script, with its folder and its `curl` changed for ones made here.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
mkdir -p "$t"/{root/versions,web,bin,make}
openssl genpkey -algorithm ed25519 -out "$t/ours" 2>/dev/null; openssl genpkey -algorithm ed25519 -out "$t/theirs" 2>/dev/null
openssl pkey -in "$t/ours" -pubout -out "$t/root/release.pub"
echo "https://example.test/v%s" >"$t/root/releases"
cat >"$t/bin/curl" <<S
#!/bin/bash
out=; while [[ \$# -gt 1 ]]; do [[ \$1 == -o ]] && out=\$2; shift; done
cp "$t/web/\${1##*/}" "\$out" 2>/dev/null
S
# Switching is switch-version.sh's own, with a test of its own: here it only moves the link.
printf '#!/bin/bash\nln -sfn "$1/versions/$2" "$1/current"\nexit "${SWITCH_EXIT:-0}"\n' >"$t/root/switch-version.sh"
chmod +x "$t/bin/curl" "$t/root/switch-version.sh"
sed -e "s#/opt/lobstack#$t/root#g" -e "s#^export PATH=.*#export PATH=$t/bin:/usr/bin:/bin#" -e 's/^\[\[ \$EUID.*//' "$here/update.sh" >"$t/update.sh"

make() { # file version, version inside, key
  mkdir -p "$t/make/$2/daemon"; echo "$2" >"$t/make/$2/VERSION"
  tar -C "$t/make" -czf "$t/web/lobstackos-cloud-$1.tar.gz" "$2"
  openssl pkeyutl -sign -rawin -inkey "$t/$3" -in "$t/web/lobstackos-cloud-$1.tar.gz" -out "$t/web/lobstackos-cloud-$1.tar.gz.sig"
}
is() { # what, want exit, version
  local code=0; bash "$t/update.sh" "$3" >/dev/null 2>&1 || code=$?
  [[ $code == "$2" ]] || { echo "FAIL $1: exit $code, not $2"; exit 1; }; echo "ok   $1"
}
make 1.0.0 1.0.0 ours; make 1.0.1 1.0.1 ours; make 1.0.2 1.0.2 ours; make 1.0.3 1.0.3 ours
make 2.0.0 2.0.0 theirs; make 3.0.0 1.0.0 ours; make 4.0.0 4.0.0 ours; echo x >>"$t/web/lobstackos-cloud-4.0.0.tar.gz"
make 5.0.0 5.0.0 ours; rm "$t/web/lobstackos-cloud-5.0.0.tar.gz.sig"

is "the first version" 0 1.0.0
[[ $(readlink "$t/root/current") == "$t/root/versions/1.0.0" ]]
is "the next one" 0 1.0.1
is "signed by someone else" 65 2.0.0
is "changed after it was signed" 65 4.0.0
is "an old one under a new name" 65 3.0.0
is "no signature" 3 5.0.0
is "not there" 3 9.9.9
is "not a version" 64 "../../etc"
is "not a version, with a command in it" 64 '1;touch x'
for v in 2.0.0 3.0.0 4.0.0 5.0.0 9.9.9; do [[ ! -e $t/root/versions/$v ]] || { echo "FAIL $v was kept"; exit 1; }; done
[[ -z $(ls -A "$t/root" | grep incoming || true) ]] || { echo "FAIL left files behind"; exit 1; }
SWITCH_EXIT=1 is "went back" 1 1.0.2
is "one more" 0 1.0.3
[[ $(ls "$t/root/versions" | wc -l) -le 3 && -d $t/root/versions/1.0.3 ]] || { echo "FAIL old versions pile up: $(ls "$t/root/versions")"; exit 1; }
echo "ok   old versions are cleared away"
