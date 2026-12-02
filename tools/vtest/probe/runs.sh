#!/bin/sh
# Usage: runs.sh <mode> <seed> [args]  (see StructProbe.java; TOOLS_DIR as in build.sh)
cd "$(dirname "$0")"
O=${TOOLS_DIR:+$TOOLS_DIR/vtest/probe/}
"../../jdk-25.0.5.1+2/bin/java.exe" -Xmx2g -cp "${O}classes;$(cat "${O}classpath.txt")" StructProbe "$@"
