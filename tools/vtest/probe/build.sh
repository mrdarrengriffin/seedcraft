#!/bin/sh
# Compile the probe against a server's classes + libraries. Run from anywhere.
#   TOOLS_DIR=<tools folder> (see ../tools-dir.mjs): inner/server-inner.jar + a server-*/libraries folder there;
#   classes go to $TOOLS_DIR/vtest/probe/classes (default: this folder, against ../../ = tools/, i.e. 26.3).
cd "$(dirname "$0")"
T=${TOOLS_DIR:-../..}
O=${TOOLS_DIR:+$TOOLS_DIR/vtest/probe/}
mkdir -p "${O}classes"
CP="$T/inner/server-inner.jar"
LIB=$(ls -d "$T"/server-*/libraries 2>/dev/null | head -1)
for j in $(find "$LIB" -name '*.jar'); do CP="$CP;$j"; done
echo "$CP" > "${O}classpath.txt"
JDK=$(ls -d "$T"/jdk-25* ../../jdk-25* 2>/dev/null | head -1)
"$JDK/bin/javac.exe" -nowarn -cp "$CP" -d "${O}classes" *.java
