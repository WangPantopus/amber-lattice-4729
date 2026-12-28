#!/bin/bash
# gallery.sh [samples] : renders the six test buildings and takes a picture of each into build/shots/
set -euo pipefail
cd "$(dirname "$0")"
samples=${1:-200}
pairs=()
while IFS=$'\t' read -r home sky far; do
  ./render.sh "homes/$home.json" "$sky" "$samples" "$far"
  pairs+=("$home:$sky")
done < <(python3 -c "import json;[print(x['home'],x['sky'],x['far'],sep='\t') for x in json.load(open('gallery.json'))]")
node shoot.cjs build/shots "${pairs[@]}"
