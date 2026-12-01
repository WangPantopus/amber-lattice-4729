'use client';

// Blur before posting (Pulse, reinvented, phase 2, PHASE-2 piece 3): faces of people who didn't ask to be in it,
// licence plates, house numbers and mail labels. The phones find them; the web can't, so the person drags a box over
// each by hand (PHASE-2: "where a phone or the web cannot do it, the person does it by hand"). The boxes show blurred
// while composing, and the blur is drawn into the photo itself before it is posted, so nobody can take it off.

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

/** A box on the photo, 0 to 1 from its top left. */
export interface BlurBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Where the photo is drawn inside the layer: its centre, its size as laid out and the angle it is turned to. The
 * Studio sizes, moves and turns the stage's <img> with CSS (StudioPicture), and a box is kept in the photo's own
 * frame (0 to 1 across the file, before any turn), since that is the file the blur is drawn into. So a point on the
 * screen is turned back by the photo's angle before it becomes a box, and the boxes are drawn in a frame turned the
 * same way: what looks blurred here is what is blurred in the file, at any angle.
 */
interface PhotoFrame {
  cx: number;
  cy: number;
  width: number;
  height: number;
  angle: number;
}

function measure(layer: HTMLElement | null): PhotoFrame | null {
  const img = layer?.parentElement?.querySelector('img');
  if (!layer || !img || !img.offsetWidth || !img.offsetHeight) return null;
  const r = img.getBoundingClientRect(),
    s = layer.getBoundingClientRect();
  let angle = 0;
  try {
    const m = new DOMMatrixReadOnly(getComputedStyle(img).transform);
    angle = Math.atan2(m.b, m.a);
  } catch {
    // No transform to read: the photo is upright.
  }
  // The turned photo's bounding box is |w cos| + |h sin| wide: what is left over is the scale of the page around it.
  const across = img.offsetWidth * Math.abs(Math.cos(angle)) + img.offsetHeight * Math.abs(Math.sin(angle));
  const scale = across > 0 ? r.width / across : 1;
  return {
    cx: r.left + r.width / 2 - s.left,
    cy: r.top + r.height / 2 - s.top,
    width: img.offsetWidth * scale,
    height: img.offsetHeight * scale,
    angle,
  };
}

const sameFrame = (a: PhotoFrame | null, b: PhotoFrame | null) =>
  a === b ||
  (!!a &&
    !!b &&
    Math.abs(a.cx - b.cx) < 0.5 &&
    Math.abs(a.cy - b.cy) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5 &&
    Math.abs(a.angle - b.angle) < 0.001);

/** Over the Studio's picture: drag to add a box (when active); each box shows blurred and can be taken off. */
export function BlurLayer({ boxes, active, onChange }: { boxes: BlurBox[]; active: boolean; onChange(next: BlurBox[]): void }) {
  const layer = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<BlurBox | null>(null);
  const [frame, setFrame] = useState<PhotoFrame | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  // The box being drawn, also kept here so letting go always reads the latest one.
  const drawing = useRef<BlurBox | null>(null);
  const shown = boxes.length > 0 || active;
  const remeasure = useCallback(() => {
    const next = measure(layer.current);
    setFrame((was) => (sameFrame(was, next) ? was : next));
  }, []);
  // Measured once the layer is on the page (never while rendering, when it isn't there yet), and again whenever the
  // photo is sized, moved, turned or swapped, or the window changes: the boxes stay on what they cover.
  useLayoutEffect(() => {
    const el = layer.current,
      stage = el?.parentElement;
    if (!shown || !el || !stage) return undefined;
    remeasure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(remeasure);
    sized?.observe(el);
    const img = stage.querySelector('img');
    if (img) sized?.observe(img);
    const changed = new MutationObserver(remeasure);
    changed.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'src'] });
    stage.addEventListener('load', remeasure, true);
    window.addEventListener('resize', remeasure);
    return () => {
      sized?.disconnect();
      changed.disconnect();
      stage.removeEventListener('load', remeasure, true);
      window.removeEventListener('resize', remeasure);
    };
  }, [shown, remeasure]);
  // A point on the screen as a place on the photo, 0 to 1 from the top left of the file as it is before any turn.
  const at = (e: React.PointerEvent) => {
    const f = measure(layer.current),
      s = layer.current?.getBoundingClientRect();
    if (!f || !s) return null;
    const dx = e.clientX - s.left - f.cx,
      dy = e.clientY - s.top - f.cy;
    const cos = Math.cos(f.angle),
      sin = Math.sin(f.angle);
    return { x: clamp01((dx * cos + dy * sin) / f.width + 0.5), y: clamp01((-dx * sin + dy * cos) / f.height + 0.5) };
  };
  const done = (keep: boolean) => {
    const box = drawing.current;
    if (keep && box && box.w > 0.02 && box.h > 0.02) onChange([...boxes, box]);
    start.current = null;
    drawing.current = null;
    setDraft(null);
  };
  if (!shown) return null;
  const place = (b: BlurBox) => ({ left: b.x * 100 + '%', top: b.y * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' });
  return (
    <div
      ref={layer}
      className="st-blur-layer"
      data-active={active || undefined}
      onPointerDown={(e) => {
        if (!active || e.target !== e.currentTarget) return;
        const p = at(e);
        if (!p) return;
        start.current = p;
        drawing.current = { ...p, w: 0, h: 0 };
        setDraft(drawing.current);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // A pointer the browser doesn't know (some pens): the box still follows it while over the picture.
        }
      }}
      onPointerMove={(e) => {
        const p0 = start.current,
          p = p0 && at(e);
        if (!p0 || !p) return;
        drawing.current = { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y) };
        setDraft(drawing.current);
      }}
      onPointerUp={() => done(true)}
      // A drag the browser took away (a call, a system gesture) leaves no half-drawn box behind.
      onPointerCancel={() => done(false)}
    >
      {frame && (
        // The photo's own frame, turned as the photo is; the boxes inside are placed by their share of the photo.
        <div
          style={{
            position: 'absolute',
            left: frame.cx,
            top: frame.cy,
            width: frame.width,
            height: frame.height,
            transform: `translate(-50%, -50%) rotate(${frame.angle}rad)`,
            pointerEvents: 'none',
          }}
        >
          {boxes.map((b, i) => (
            <span key={i} className="st-blur-box" style={{ ...place(b), pointerEvents: active ? 'auto' : 'none' }}>
              {active && (
                <button type="button" aria-label="Take this blur off" onClick={() => onChange(boxes.filter((_, j) => j !== i))}>
                  <X aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
          {draft && <span className="st-blur-box st-blur-draft" style={place(draft)} />}
        </div>
      )}
    </div>
  );
}

/**
 * Covers the box with a coarse copy of itself: the box is drawn down to a few pixels and back up, which every browser
 * does (scaling an image), so what was under it can't be read whether or not the browser has canvas filters. Safari
 * has none: there `ctx.filter` is quietly ignored, and a blur made only with it posted the photo unblurred.
 */
function coarsen(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, x: number, y: number, bw: number, bh: number, radius: number) {
  const cell = Math.max(8, radius);
  const sw = Math.max(1, Math.round(bw / cell)),
    sh = Math.max(1, Math.round(bh / cell));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext('2d');
  if (!sctx) throw new Error('blur');
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(canvas, x, y, bw, bh, 0, 0, sw, sh);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, sw, sh, x, y, bw, bh);
  ctx.restore();
}

/** The photo with each box blurred into it, as a new file of the same kind; the original is left as it was. */
export async function blurInto(file: File, boxes: BlurBox[]): Promise<File> {
  if (!boxes.length) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    // No canvas at all: nothing can be blurred in, so the post stops here instead of going up unblurred.
    if (!ctx) throw new Error('blur');
    ctx.drawImage(img, 0, 0);
    const radius = Math.max(12, Math.round(Math.max(w, h) / 45));
    // A browser with canvas filters says 'none' here before any is set; one without them says nothing.
    const filters = typeof ctx.filter === 'string';
    for (const b of boxes) {
      const x = Math.min(w - 1, Math.max(0, Math.round(b.x * w))),
        y = Math.min(h - 1, Math.max(0, Math.round(b.y * h))),
        bw = Math.max(1, Math.min(w - x, Math.round(b.w * w))),
        bh = Math.max(1, Math.min(h - y, Math.round(b.h * h)));
      // First made unreadable in a way every browser draws; then smoothed where the browser can.
      coarsen(ctx, canvas, x, y, bw, bh, radius);
      // Twice over, with the box's own pixels only, so the blur can't be read back from its edges.
      for (let pass = 0; filters && pass < 2; pass++) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, bw, bh);
        ctx.clip();
        ctx.filter = `blur(${radius}px)`;
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
      }
    }
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blur'))), 'image/jpeg', 0.92));
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  } finally {
    URL.revokeObjectURL(url);
  }
}
