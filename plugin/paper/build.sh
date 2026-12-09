#!/bin/sh
# Builds SeedcraftLive.jar with plain javac + jar (no Gradle), against paper-api and the libraries a Paper server unpacks on its
# first start. Usage: plugin/paper/build.sh <paper server folder> [jdk folder]
#   e.g. plugin/paper/build.sh tools/paper-mvp tools/jdk-25.0.5.1+2
# The server folder needs paper-api-*.jar (from repo.papermc.io) and libraries/ (start the server once).
set -e
here=$(cd "$(dirname "$0")" && pwd)
srv=$(cd "$1" && pwd)
jdk=${2:+$(cd "$2" && pwd)/bin/}
sep=:; win=; case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) sep=';'; win=1;; esac
p() { if [ -n "$win" ]; then cygpath -w "$1"; else echo "$1"; fi; }   # (Windows' javac wants C:\ paths)
cp=$(p "$(ls "$srv"/paper-api-*.jar | head -1)")
for j in $(find "$srv/libraries" -name '*.jar'); do cp="$cp$sep$(p "$j")"; done
out="$here/build"
rm -rf "$out"; mkdir -p "$out/classes"
"${jdk}javac" --release 25 -nowarn -cp "$cp" -d "$out/classes" $(find "$here/src" -name '*.java')
cp "$here"/resources/*.yml "$out/classes/"
"${jdk}jar" --create --file "$out/SeedcraftLive.jar" -C "$out/classes" .
echo "Built $out/SeedcraftLive.jar: copy it to the server's plugins/ folder."
