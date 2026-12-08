#!/bin/sh
# ab-runs.sh <out dir> — job-trace.mjs on two production builds, interleaved: NEW_BASE (default :8811) and OLD_BASE (:8812).
# Primes each origin's game data first, then desktop link / zoom twice, 360 px link / zoom once, and a map pan at each size.
OUT=$1; NEW=${NEW_BASE:-http://127.0.0.1:8811/explorer/}; OLD=${OLD_BASE:-http://127.0.0.1:8812/explorer/}
J="node $(dirname "$0")/job-trace.mjs"
for b in old new; do eval B=\$$(echo $b | tr a-z A-Z); BASE=$B OUT=$OUT MAX=120000 SCEN=link $J prime-$b > /dev/null; done
for i in 1 2; do for b in old new; do eval B=\$$(echo $b | tr a-z A-Z)
  BASE=$B OUT=$OUT CLEARCHUNKS=1 SCEN=link $J link-$b$i > /dev/null; BASE=$B OUT=$OUT CLEARCHUNKS=1 SCEN=zoom $J zoom-$b$i > /dev/null; done; done
for b in old new; do eval B=\$$(echo $b | tr a-z A-Z)
  BASE=$B OUT=$OUT CLEARCHUNKS=1 SCEN=link W=360 H=740 MOBILE=1 $J m-link-$b > /dev/null; BASE=$B OUT=$OUT CLEARCHUNKS=1 SCEN=zoom W=360 H=740 MOBILE=1 $J m-zoom-$b > /dev/null
  echo "pan $b desktop: $(BASE=$B OUT=$OUT SCEN=pan $J pan 2>&1 | grep pan:)"; echo "pan $b 360: $(BASE=$B OUT=$OUT SCEN=pan W=360 H=740 MOBILE=1 $J pan 2>&1 | grep pan:)"; done
echo done
