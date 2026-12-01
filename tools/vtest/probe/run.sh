#!/bin/sh
# Usage: run.sh <mode> <seed> [args]  (see Probe.java)
cd "$(dirname "$0")"
"../../jdk-25.0.5.1+2/bin/java.exe" -Xmx1500m -cp "classes;$(cat classpath.txt)" Probe "$@"
