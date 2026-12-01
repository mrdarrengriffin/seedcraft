#!/bin/sh
# Usage: runs.sh <mode> <seed> [args]  (see StructProbe.java)
cd "$(dirname "$0")"
"../../jdk-25.0.5.1+2/bin/java.exe" -Xmx2g -cp "classes;$(cat classpath.txt)" StructProbe "$@"
