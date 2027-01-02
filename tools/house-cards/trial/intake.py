# python3 intake.py : every photo in inbox/ becomes photos/T01.jpg ... with location, date and device details left out.
# The originals stay in inbox/. A row per photo goes into scores.csv, with a first note on dark, bright or blurry pictures.
import csv, os, subprocess, sys, tempfile, numpy as np
from PIL import Image, ImageOps
here = os.path.dirname(os.path.abspath(__file__)); inbox, photos, sheet = (os.path.join(here, n) for n in ('inbox', 'photos', 'scores.csv'))
cols = ['code', 'original', 'photo_note', 'weather', 'shape_1to5', 'colors_1to5', 'thats_my_home_yes_partly_no', 'most_wrong', 'would_use_yes_no']
os.makedirs(inbox, exist_ok=True); os.makedirs(photos, exist_ok=True); os.makedirs(os.path.join(here, 'lists'), exist_ok=True)
rows = list(csv.DictReader(open(sheet))) if os.path.exists(sheet) else []
seen = {r['original'] for r in rows}; sky = 'sunny'  # sunny for everyone, so colors can be judged
for name in sorted(os.listdir(inbox)):
    if name in seen or name.startswith('.'): continue
    src = os.path.join(inbox, name)
    try:
        if name.lower().endswith(('.heic', '.heif')):
            tmp = os.path.join(tempfile.mkdtemp(), 'a.jpg'); subprocess.run(['sips', '-s', 'format', 'jpeg', src, '--out', tmp], check=True, capture_output=True); src = tmp
        im = ImageOps.exif_transpose(Image.open(src)).convert('RGB')
    except Exception as e: print('could not read', name, type(e).__name__); continue
    im.thumbnail((1600, 1600)); clean = Image.fromarray(np.asarray(im)); g = np.asarray(im.convert('L').resize((800, max(1, 800 * im.height // im.width))), float)
    lap = 4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:]
    note = [t for t, bad in (('dark', g.mean() < 55), ('too bright', g.mean() > 215), ('blurry', lap.var() < 60 and g.mean() >= 55), ('small', max(im.size) < 900)) if bad]
    code = 'T%02d' % (len(rows) + 1); clean.save(os.path.join(photos, code + '.jpg'), quality=92)
    rows.append(dict.fromkeys(cols, '') | {'code': code, 'original': name, 'photo_note': ' + '.join(note) or 'clear', 'weather': sky}); print(code, name, '|', rows[-1]['photo_note'])
with open(sheet, 'w', newline='') as f: w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
