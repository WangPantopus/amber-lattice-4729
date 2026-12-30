'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Maximize2, Minimize2, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { LEAST, boxFrom, changed, covered, opened, type Box } from './coverFile';
import { Busy, Problem, primaryButton, quietButton, secondaryButton } from './parts';

const CANT_OPEN = "This browser can't open this kind of photo, so it can't cover a part of it. Take it as a JPEG, or leave it out.";
const NOT_LOADED = "We couldn't load your photo. Check your connection and try again.";
const STEP = 0.02;
/** For a finger, and for whoever uses a screen reader, whose arrow keys do something else. */
const MOVES = [['Move left', ArrowLeft, { x: -STEP }], ['Move right', ArrowRight, { x: STEP }], ['Move up', ArrowUp, { y: -STEP }], ['Move down', ArrowDown, { y: STEP }], ['Larger', Maximize2, { x: -STEP / 2, y: -STEP / 2, w: STEP, h: STEP }], ['Smaller', Minimize2, { x: STEP / 2, y: STEP / 2, w: -STEP, h: -STEP }]] as const;
const hundredth = (part: number) => `${Math.round(part * 100)}%`;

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
  const [cant, setCant] = useState('');
  const [tries, setTries] = useState(0);
  const adds = useRef<HTMLButtonElement>(null);

  // Its own copy, once: the picture is drawn from the file itself, and the page brings new links to it while somebody draws.
  const link = useRef(url);
  link.current = url;
  useEffect(() => {
    let live = true;
    let made = '';
    void (async () => {
      const blob = await fetch(link.current).then((r) => (r.ok ? r.blob() : null), () => null);
      if (!live) return;
      if (!blob) { setCant(NOT_LOADED); return; }
      const opens = await opened(blob).then((picture) => { picture.close(); return true; }, () => false);
      if (!live) return;
      if (!opens) { setCant(CANT_OPEN); return; }
      made = URL.createObjectURL(blob);
      setPhoto({ blob, url: made });
    })();
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [tries]);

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
  const alter = (i: number, by: Partial<Box>) => setBoxes(boxes.map((box, j) => (j === i ? changed(box, by) : box)));
  // What had the focus is gone with the box.
  const without = (left: Box[]) => { setBoxes(left); setChosen(-1); adds.current?.focus(); };
  const press = (e: React.KeyboardEvent, i: number) => {
    const way = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); without(boxes.filter((_, j) => j !== i)); return; }
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    alter(i, e.shiftKey ? { w: way[0], h: way[1] } : { x: way[0], y: way[1] });
  };
  const use = async () => {
    if (!photo || !boxes.length || busy) return;
    setBusy(true);
    setProblem('');
    const file = await covered(photo.blob, boxes).catch(() => null);
    if (!file) setProblem("This browser couldn't draw the covered photo. Your photo is as it was. Leave it out, or take a smaller one.");
    else try { await onUse(file); } catch (error) { setProblem((error as Error).message); }
    setBusy(false);
  };
  if (cant) return <div className="space-y-4"><p role="alert" className="rounded-2xl bg-app-surface-sunken p-4 text-sm leading-5 text-app-text-strong">{cant}</p>{cant === NOT_LOADED && <button type="button" className={primaryButton} onClick={() => { setCant(''); setTries(tries + 1); }}>Try again</button>}<button type="button" className={secondaryButton} onClick={onBack}>Back</button></div>;
  const one = boxes[chosen];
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
      <p role="status" className="sr-only">{boxes.length === 1 ? '1 part is covered.' : `${boxes.length} parts are covered.`}{one && ` Part ${chosen + 1} starts ${hundredth(one.x)} from the left and ${hundredth(one.y)} from the top. It is ${hundredth(one.w)} wide and ${hundredth(one.h)} high.`}</p>
      {one && (
        <div role="group" aria-label={`Covered part ${chosen + 1}`} className="flex flex-wrap justify-center gap-1">
          {MOVES.map(([name, Icon, by]) => <button key={name} type="button" aria-label={name} title={name} disabled={busy} onClick={() => alter(chosen, by)} className="grid h-11 w-11 place-items-center rounded-xl border border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover"><Icon className="h-4 w-4" aria-hidden /></button>)}
          <button type="button" aria-label="Take this box off" title="Take this box off" disabled={busy} onClick={() => without(boxes.filter((_, j) => j !== chosen))} className="grid h-11 w-11 place-items-center rounded-xl border border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover"><Trash2 className="h-4 w-4" aria-hidden /></button>
        </div>
      )}
      <div className="flex flex-wrap justify-center gap-1">
        <button ref={adds} type="button" className={quietButton} disabled={!photo || busy} onClick={add}><Plus className="h-4 w-4" aria-hidden />Add a box</button>
        <button type="button" className={quietButton} disabled={!boxes.length || busy} onClick={() => { if (boxes.length > 1) { setBoxes(boxes.slice(0, -1)); setChosen(-1); } else without([]); }}><Undo2 className="h-4 w-4" aria-hidden />Undo</button>
        <button type="button" className={quietButton} disabled={!boxes.length || busy} onClick={() => without([])}><RotateCcw className="h-4 w-4" aria-hidden />Start again</button>
      </div>
      <Problem>{problem}</Problem>
      <div className="grid grid-cols-2 gap-2.5"><button type="button" className={secondaryButton} disabled={busy} onClick={onBack}>Back</button>
        <button type="button" className={primaryButton} disabled={!boxes.length || busy} onClick={() => void use()}><Busy on={busy}>Use this photo</Busy></button></div>
    </div>
  );
}
