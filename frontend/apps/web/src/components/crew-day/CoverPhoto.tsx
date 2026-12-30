'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, RotateCcw, Undo2 } from 'lucide-react';
import { LEAST, boxFrom, changed, covered, type Box } from './coverFile';
import { Busy, Problem, primaryButton, quietButton, secondaryButton } from './parts';

const CANT_OPEN = "This browser can't open this kind of photo, so it can't cover a part of it. Take it as a JPEG, or leave it out.";
const STEP = 0.02;

/**
 * Covering parts of one photo with solid boxes, by finger, mouse or keyboard. `onUse` gets a new picture in which what is under a box
 * isn't there any more. Nothing is looked for or suggested: whoever took the photo decides what to cover.
 */
export default function CoverPhoto({ url, onUse, onBack }: { url: string; onUse: (photo: File) => Promise<void>; onBack: () => void }) {
  const area = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [chosen, setChosen] = useState(-1);
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null);
  const [drawn, setDrawn] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [cant, setCant] = useState(false);

  // Its own copy: the picture is drawn from the file itself, and a link to it may end meanwhile.
  useEffect(() => {
    let live = true;
    let made = '';
    fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('gone')))).then(async (blob) => {
      (await createImageBitmap(blob)).close();
      if (!live) return;
      made = URL.createObjectURL(blob);
      setPhoto({ blob, url: made });
    }).catch(() => { if (live) setCant(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [url]);

  const at = (e: React.PointerEvent) => { const r = (area.current as HTMLDivElement).getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const down = (e: React.PointerEvent) => { if (busy || !e.isPrimary || e.button !== 0) return; e.preventDefault(); area.current?.setPointerCapture(e.pointerId); setFrom(at(e)); setDrawn(null); };
  const move = (e: React.PointerEvent) => { if (from) setDrawn(boxFrom(from, at(e))); };
  const up = (e: React.PointerEvent) => {
    if (!from) return;
    const box = boxFrom(from, at(e));
    setFrom(null);
    setDrawn(null);
    // A tap is no box.
    if (box.w < LEAST && box.h < LEAST) return;
    setBoxes([...boxes, changed(box, {})]);
    setChosen(boxes.length);
  };
  const add = () => { setBoxes([...boxes, { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }]); setChosen(boxes.length); setTimeout(() => area.current?.querySelector<HTMLElement>(`[data-box="${boxes.length}"]`)?.focus(), 0); };
  const press = (e: React.KeyboardEvent, i: number) => {
    const way = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setBoxes(boxes.filter((_, j) => j !== i)); setChosen(-1); return; }
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    setBoxes(boxes.map((box, j) => (j === i ? changed(box, e.shiftKey ? { w: way[0], h: way[1] } : { x: way[0], y: way[1] }) : box)));
  };
  const use = async () => {
    if (!photo || !boxes.length || busy) return;
    setBusy(true);
    setProblem('');
    try { await onUse(await covered(photo.blob, boxes)); } catch (error) { setProblem((error as Error)?.message || "We couldn't save the covered photo. Please try again."); }
    setBusy(false);
  };
  if (cant) return <div className="space-y-4"><p role="alert" className="rounded-2xl bg-app-surface-sunken p-4 text-sm leading-5 text-app-text-strong">{CANT_OPEN}</p><button type="button" className={secondaryButton} onClick={onBack}>Back</button></div>;
  const place = (box: Box) => ({ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` });
  return (
    <div className="space-y-4">
      <p className="text-sm leading-5 text-app-text-strong">Draw over a face, a license plate or a house number. What you cover is gone from the photo.</p>
      <div className="grid place-items-center rounded-2xl bg-app-surface-sunken">
        {photo ? (
          <div ref={area} className="relative touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { setFrom(null); setDrawn(null); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt="Your photo" draggable={false} className="block max-h-[48dvh] max-w-full" />
            {boxes.map((box, i) => <button key={i} type="button" data-box={i} disabled={busy} aria-label={`Covered part ${i + 1} of ${boxes.length}. Arrows move it, Shift and arrows change its size, Delete takes it off.`} onFocus={() => setChosen(i)} onKeyDown={(e) => press(e, i)}
              className={`absolute bg-gray-900 ${chosen === i ? 'outline outline-2 outline-offset-2 outline-primary-500' : ''}`} style={place(box)} />)}
            {drawn && <span aria-hidden className="absolute bg-gray-900/80" style={place(drawn)} />}
          </div>
        ) : <p role="status" className="py-16 text-sm text-app-text-secondary">Opening your photo…</p>}
      </div>
      <p role="status" className="sr-only">{boxes.length === 1 ? '1 part is covered.' : `${boxes.length} parts are covered.`}</p>
      <div className="flex flex-wrap justify-center gap-1">
        <button type="button" className={quietButton} disabled={!photo || busy} onClick={add}><Plus className="h-4 w-4" aria-hidden />Add a box</button>
        <button type="button" className={quietButton} disabled={!boxes.length || busy} onClick={() => { setBoxes(boxes.slice(0, -1)); setChosen(-1); }}><Undo2 className="h-4 w-4" aria-hidden />Undo</button>
        <button type="button" className={quietButton} disabled={!boxes.length || busy} onClick={() => { setBoxes([]); setChosen(-1); }}><RotateCcw className="h-4 w-4" aria-hidden />Start again</button>
      </div>
      <Problem>{problem}</Problem>
      <div className="grid grid-cols-2 gap-2.5"><button type="button" className={secondaryButton} disabled={busy} onClick={onBack}>Back</button>
        <button type="button" className={primaryButton} disabled={!boxes.length || busy} onClick={() => void use()}><Busy on={busy}>Use this photo</Busy></button></div>
    </div>
  );
}
