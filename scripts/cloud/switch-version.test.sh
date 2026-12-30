#!/usr/bin/env bash
# switch-version.sh against a tiny stand-in for the app. Run: scripts/cloud/switch-version.test.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); t=$(mktemp -d); port=$((20000 + RANDOM % 20000))
cleanup() { [[ -f $t/pid ]] && kill "$(cat "$t/pid")" 2>/dev/null || true; rm -rf "$t"; }; trap cleanup EXIT
mkdir -p "$t"/versions/{one,two,crash,mute} "$t/data/work"

# Each version writes its name in the "database" as it starts, the way a migration would.
app() { cat <<J
const fs=require('fs'),http=require('http');const d=process.argv[2];
const h=fs.openSync(d+'/app.db','a');fs.writeSync(h,'$1;');
$2
J
}
listen="http.createServer((q,r)=>r.end('$$')).listen($port,'127.0.0.1');"
app one "$listen" >"$t/versions/one/app.js"; app two "$listen" >"$t/versions/two/app.js"
app crash "$listen setTimeout(()=>process.exit(1),1200);" >"$t/versions/crash/app.js"
app mute "setInterval(()=>{},1000);" >"$t/versions/mute/app.js"

cat >"$t/start" <<S
#!/usr/bin/env bash
node "$t/current/app.js" "$t/data" >/dev/null 2>&1 9>&- & echo \$! >"$t/pid"
S
# Answers before it has stopped anything, as Fly's does.
cat >"$t/stop" <<S
#!/usr/bin/env bash
(sleep 1; kill \$(cat "$t/pid")) >/dev/null 2>&1 9>&- &
S
printf '#!/usr/bin/env bash\n' >"$t/deaf"; chmod +x "$t"/{start,stop,deaf}
export START_CMD=$t/start STOP_CMD=$t/stop HEALTH_URL=http://127.0.0.1:$port HOLD_SECONDS=2 WAIT_SECONDS=6

ln -s "$t/versions/one" "$t/current"; "$t/start"; sleep 1
is() { [[ $2 == "$3" ]] && echo "ok   $1" || { echo "FAIL $1: wanted '$3', got '$2'"; exit 1; }; }
go() { local c=0; "$here/switch-version.sh" "$t" "$1" >/dev/null 2>&1 || c=$?; echo $c; }
in_use() { basename "$(readlink "$t/current")"; }

is 'a good version is switched to' "$(go two)" 0;           is '  and is in use' "$(in_use)" two
is '  and really started' "$(cat "$t/data/app.db")" 'one;two;'
echo mine >"$t/data/work/notes.txt"; echo deep >"$t/data/work/deep.db"; chmod 700 "$t/data"; chmod 750 "$t/data/work"
is 'one that falls over is left' "$(go crash)" 1;           is '  and the last good one is in use' "$(in_use)" two
is '  with the database as it was' "$(cat "$t/data/app.db")" 'one;two;two;'
is '  and the file the person made' "$(cat "$t/data/work/notes.txt")" mine
is '  and the folders still theirs alone' "$(stat -c %a "$t/data" "$t/data/work" | xargs)" '700 750'
is '  and a database further in' "$(cat "$t/data/work/deep.db")" deep
is 'one that never answers is left' "$(go mute)" 1;         is '  and the last good one is in use' "$(in_use)" two
is 'an app that will not stop is left alone' "$(STOP_CMD=$t/deaf START_CMD=$t/deaf go one)" 3; is '  with nothing changed' "$(in_use)" two
is 'a version that is not there is refused' "$(go nope)" 64; is 'so is a path' "$(go ../one)" 64

# The starting computer: no data yet, and no app to answer. Neither version works there, and data/ must still be its owner's.
"$t/stop"; sleep 2; mkdir -p "$t/empty/data"; chmod 700 "$t/empty/data"; ln -s "$t/versions" "$t/empty/versions"; ln -s "$t/empty/versions/one" "$t/empty/current"
c=0; STOP_CMD=$t/deaf START_CMD=$t/deaf WAIT_SECONDS=4 "$here/switch-version.sh" "$t/empty" two >/dev/null 2>&1 || c=$?
is 'with nothing to answer, neither works' "$c" 2; is '  and an empty data folder keeps its mode' "$(stat -c %a "$t/empty/data")" 700
