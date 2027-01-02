#!/bin/bash
# render.sh <parts list.json> <weather> [samples] [far: city|field|palms|firs]
# Draws one home once for that weather into build/page/<name>/. Needs a Mac with Metal ray tracing, python3, numpy and Pillow.
set -euo pipefail
list=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
sky=$2
samples=${3:-200}
far=${4:-}
cd "$(dirname "$0")"
name=$(basename "$list" .json)
mkdir -p "build/page/$name" "build/layers/$name"
if [ ! -x build/trace ] || [ -n "$(find src -name '*.swift' -newer build/trace)" ]; then swiftc -O src/geo.swift src/build.swift src/main.swift -o build/trace; fi
settings=$(python3 -c "import json,sys;print(json.load(open('page/weather.json'))[sys.argv[1]]['env'])" "$sky")
# shellcheck disable=SC2086 # the settings are words on purpose
env $settings FAR="$far" build/trace 3 "$samples" "build/layers/$name" src "$list" | grep -E 'SPEC|ERR|traced'
python3 src/pack.py "build/layers/$name" "build/page/$name"
mv "build/page/$name/meta.json" "build/page/$name/cam.json"
cp page/scene.js page/weather.json build/page/
