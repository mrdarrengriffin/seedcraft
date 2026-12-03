#!/bin/sh
# Usage: runs.sh <mode> <seed> [args]  (see StructProbe.java; TOOLS_DIR as in build.sh)
# with TOOLS_DIR (a worktree), run from that checkout's probe folder: its classes, classpath.txt and ../../jdk are there
if [ -n "$TOOLS_DIR" ]; then cd "$TOOLS_DIR/vtest/probe"; else cd "$(dirname "$0")"; fi
O=
"../../jdk-25.0.5.1+2/bin/java.exe" -Xmx2g -cp "${O}classes;$(cat "${O}classpath.txt")" StructProbe "$@"
