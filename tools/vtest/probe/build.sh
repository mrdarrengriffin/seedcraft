#!/bin/sh
# Compile the probe against the 26.3 server classes + libraries. Run from anywhere.
cd "$(dirname "$0")"
T=../..
CP="$T/inner/server-inner.jar"
for j in $(find $T/server-20261130/libraries -name '*.jar'); do CP="$CP;$j"; done
echo "$CP" > classpath.txt
"$T/jdk-25.0.5.1+2/bin/javac.exe" -nowarn -cp "$CP" -d classes *.java
