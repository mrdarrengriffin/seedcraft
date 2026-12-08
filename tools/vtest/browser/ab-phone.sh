#!/bin/sh
# ab-phone.sh <out dir> <first n> <last n> — 360 px zoom and link runs on both builds, interleaved (see ab-runs.sh)
OUT=$1; NEW=${NEW_BASE:-http://127.0.0.1:8811/explorer/}; OLD=${OLD_BASE:-http://127.0.0.1:8812/explorer/}
J="node $(dirname "$0")/job-trace.mjs"
for i in $(seq $2 $3); do for b in new old; do eval B=\$$(echo $b | tr a-z A-Z)
  BASE=$B OUT=$OUT CLEARCHUNKS=1 SCEN=zoom W=360 H=740 MOBILE=1 $J m-zoom-$b$i > /dev/null; BASE=$B OUT=$OUT CLEARCHUNKS=1 SCEN=link W=360 H=740 MOBILE=1 $J m-link-$b$i > /dev/null; done; done
