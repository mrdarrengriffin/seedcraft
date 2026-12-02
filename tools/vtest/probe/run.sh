#!/bin/sh
# Usage: run.sh <mode> <seed> [args]  (see Probe.java; TOOLS_DIR as in build.sh)
cd "$(dirname "$0")"
O=${TOOLS_DIR:+$TOOLS_DIR/vtest/probe/}
"../../jdk-25.0.5.1+2/bin/java.exe" -Xmx1500m -cp "${O}classes;$(cat "${O}classpath.txt")" Probe "$@"
