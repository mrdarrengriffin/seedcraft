#!/bin/sh
# Usage: runs.sh <mode> <seed> [args]  (see StructProbe.java; TOOLS_DIR as in build.sh)
# with TOOLS_DIR (a worktree), run from that checkout's probe folder: its classes, classpath.txt and ../../jdk are there
S=$(cd "$(dirname "$0")" && pwd)
if [ -n "$TOOLS_DIR" ]; then cd "$TOOLS_DIR/vtest/probe"; else cd "$S"; fi
# the JDK: TOOLS_DIR's own jdk-25*, else this checkout's tools/ (e.g. TOOLS_DIR=tools/mc-26.4 has none)
JDK=$(ls -d ../../jdk-25* "$S"/../../jdk-25* 2>/dev/null | head -1)
O=
"$JDK/bin/java.exe" -Xmx2g -cp "${O}classes;$(cat "${O}classpath.txt")" StructProbe "$@"
