#!/bin/bash
# draw.sh T01 : draws lists/T01.json in the weather its row in scores.csv names, as cards/T01.png
set -euo pipefail
cd "$(dirname "$0")"
code=$1
sky=$(python3 -c "import csv,sys;print(next(r['weather'] for r in csv.DictReader(open('scores.csv')) if r['code']==sys.argv[1]))" "$code")
../render.sh "lists/$code.json" "$sky"
node ../shoot.cjs cards "$code:$sky"
