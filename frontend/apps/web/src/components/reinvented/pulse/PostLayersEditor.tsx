'use client';

// The Post composer's Stamp, Play and Illuminate (Pulse, reinvented; founder, 2026-11-29). Today's composer makes a Post
// with up to 9 photos and videos; this opens over it, on the post's first photo, with the Studio's own tools: the stamp
// layer and tray (stamps/), the playable items and their forms (play/), the dots and their panel (dots/). Nothing here
// is a second editor: the layers, the forms and their styles are the Studio's. The photo shows whole at its own shape,
// so a place on the layer is a place on the picture (CONTRACT 2b), as the new Pulse draws it back.
//
// What is placed is kept by the composer (PostLayersDraft) and sent as the post's `studio`, as the Studio's own post
// sends it. A photo from the library isn't "now": no weather, sunset or height, and its time is the photo's own when
// the file says it (as the Studio does for a library photo).

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { post } from '@pantopus/api/client';
import { readCaptureMetadata } from '@/components/feed/composer/mediaLocation';
import StampLayer, { STAMP_TINT, StampIcon } from '../stamps/StampLayer';
import { STAMP_KINDS, stampLabel, type PlacedStamp, type StampKind, type StampValues } from '../stamps/stampTypes';
import { MAX_PLAY, PLAY_MAKERS, PlayEditLayer, PlayMaker, playWire, swatchBox } from '../play/PlayEdit';
import type { PlayItem, PlayKind } from '../play/playTypes';
import { DotEditLayer, DotEditPanel, dotsWire, MAX_DOTS, newDot, usePantopusAiOn, type DotDraft } from '../dots/DotEdit';
import { isSwitchedOff, useRereadSwitch } from '../switchOff';
import type { PostLayersDraft, PostLayersTool } from './postLayers';
import '../studio/studio.css';
import './postLayers.css';

// A before and after is two photos drawn into one picture by the Studio; here the cover goes out as it is.
const MAKERS = PLAY_MAKERS.filter((m) => m.kind !== 'before_after');

const TOOLS: { tool: PostLayersTool; label: string }[] = [
  { tool: 'stamp', label: 'Stamp' },
  { tool: 'play', label: 'Play' },
  { tool: 'dots', label: 'Illuminate' },
];

const round = (n: number) => Math.round(n * 10000) / 10000;

export default function PostLayersEditor({
  file,
  value,
  start,
  point,
  onDone,
}: {
  /** The post's first photo. */
  file: File;
  /** What is already placed on it. */
  value: PostLayersDraft | null;
  start: PostLayersTool;
  /** Where the post will show, when it has a place: the stamps read it. */
  point: { latitude: number; longitude: number } | null;
  /** Done (also Escape): what is placed now; null when nothing is. */
  onDone(next: PostLayersDraft | null): void;
}) {
  const kept = value?.cover === file ? value : null;
  const [url, setUrl] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  // The photo's own shape (width over height), once it has drawn; the layers wait for it.
  const [shape, setShape] = useState<number | null>(null);
  const [unshown, setUnshown] = useState(false);
  const [tool, setTool] = useState<PostLayersTool>(start);
  const [stamps, setStamps] = useState<PlacedStamp[]>(kept?.stamps ?? []);
  const [picked, setPicked] = useState<StampKind | null>(null);
  const [play, setPlay] = useState<PlayItem[]>(kept?.play ?? []);
  const [making, setMaking] = useState<PlayKind | 'dial' | null>(null);
  const [dots, setDots] = useState<DotDraft[]>(kept?.dots ?? []);
  const [pickedDot, setPickedDot] = useState<string | null>(null);
  // A library photo that says when it was taken is stamped with that time, as the server does; otherwise now.
  const [takenAt, setTakenAt] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void readCaptureMetadata(file).then((m) => {
      if (current) setTakenAt(m?.capturedAt ?? null);
    });
    return () => {
      current = false;
    };
  }, [file]);

  const reread = useRereadSwitch();
  const preview = useQuery({
    // Today's place preview with the values the stamps would carry there (CONTRACT 2a), as the Studio asks it.
    queryKey: ['moments', 'preview', 'post-layers', point?.latitude ?? null, point?.longitude ?? null],
    enabled: !!point,
    queryFn: ({ signal }) => post<{ stamps?: StampValues }>('/api/moments/place-preview', { ...point, weather: false, stamps: true }, { signal }),
    retry: (count, error) => !isSwitchedOff(error) && count < 1,
    staleTime: 60000,
  });
  // "The switch is off for you": the composer reads it again, closes this and keeps the photos and the words.
  useEffect(() => {
    if (preview.error && isSwitchedOff(preview.error)) void reread();
  }, [preview.error, reread]);
  const sv = point ? preview.data?.stamps : undefined;
  const zone = sv?.time?.zone;
  const taken = takenAt ? new Date(takenAt) : null;
  const when =
    taken && !Number.isNaN(taken.getTime())
      ? {
          date_label: taken.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone }),
          label: taken.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }),
        }
      : null;
  const stampValue = (kind: StampKind): unknown => {
    if (!sv) return null;
    switch (kind) {
      case 'postmark':
        return sv.postmark ? { ...sv.postmark, ...(when ? { date_label: when.date_label, time_label: when.label } : {}), weather: null } : null;
      case 'time':
        return sv.time ? (when ? { ...sv.time, ...when } : sv.time) : null;
      case 'place':
        return sv.place || null;
      case 'home_distance':
        return sv.home_distance || null;
      default:
        // Weather, sunset and height are for a picture the app's camera takes now, where it stands.
        return null;
    }
  };
  const shownStamps = stamps.filter((st) => stampValue(st.kind) != null);
  // Until the place's values are read (or when that read failed), which stamps this place has isn't known: the stamps
  // the editor opened with stay in what Done hands back. Closed in that moment, it handed back none of them.
  const placedStamps = point && preview.data === undefined ? stamps : shownStamps;
  const aiOn = usePantopusAiOn(true);

  function placeStamp(kind: StampKind) {
    if (stamps.some((st) => st.kind === kind)) {
      setStamps(stamps.filter((st) => st.kind !== kind));
      setPicked(null);
      return;
    }
    // A free spot near the middle, clear of the stamps already down; the postmark low on the left (the Studio's spots).
    const slots =
      kind === 'postmark'
        ? [[0.27, 0.66], [0.27, 0.42], [0.72, 0.66]]
        : [[0.38, 0.52], [0.38, 0.45], [0.38, 0.38], [0.38, 0.31], [0.64, 0.6], [0.64, 0.52], [0.38, 0.8]];
    const wide = (other: StampKind) => other === 'postmark' || kind === 'postmark';
    const near = (x: number, y: number) =>
      shownStamps.some((st) => Math.abs(st.x - x) < (wide(st.kind) ? 0.25 : 0.2) && Math.abs(st.y - y) < (wide(st.kind) ? 0.12 : 0.06));
    const [x, y] = slots.find(([sx, sy]) => !near(sx, sy)) || slots[0];
    setStamps([...stamps, { kind, x, y, scale: 1, rotation: kind === 'postmark' ? -9 : 0 }]);
    setPicked(kind);
  }

  /** What is placed now, as the composer keeps it and the post sends it. */
  function draft(): PostLayersDraft | null {
    const stampsOut = placedStamps.map(({ kind, x, y, scale, rotation }) => ({ kind, x: round(x), y: round(y), scale, rotation }));
    const playOut = playWire(play).map((it) => ({ ...it, ...(it.kind === 'swatch' ? { box: swatchBox(it.x, it.y) } : {}) }));
    const dotsOut = dotsWire(dots, { things: aiOn, links: true });
    const any = stampsOut.length + playOut.length + dotsOut.length > 0;
    // A dot left unfinished stays in the draft (it can be finished later) and is not sent.
    if (!any && !dots.length) return null;
    return {
      cover: file,
      stamps: placedStamps,
      play,
      dots,
      studio: any
        ? {
            stamps: stampsOut,
            ...(playOut.length ? { play: playOut } : {}),
            ...(dotsOut.length ? { dots: dotsOut } : {}),
            ...(takenAt ? { taken_at: takenAt } : {}),
          }
        : null,
      counts: { stamps: stampsOut.length, play: playOut.length, dots: dotsOut.length },
    };
  }
  const done = useRef(() => onDone(draft()));
  done.current = () => onDone(draft());

  // Escape closes what is open, innermost first; with nothing open it is Done. Nothing placed is ever thrown away by a key.
  const back = useRef(() => {});
  back.current = () => {
    if (making) setMaking(null);
    else if (pickedDot) setPickedDot(null);
    else if (picked) setPicked(null);
    else done.current();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      back.current();
    };
    document.addEventListener('keydown', onKey, true);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = before;
    };
  }, []);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  if (typeof document === 'undefined') return null;
  const ready = !!shape && !unshown;
  return createPortal(
    <div
      ref={root}
      className="st-studio plx"
      role="dialog"
      aria-modal="true"
      aria-label="Stamp, Play and Illuminate on the first photo"
      tabIndex={-1}
      data-post-layers
    >
      <header className="plx-top">
        <div>
          <h2>On the first photo</h2>
          <p>People see these when they open the photo.</p>
        </div>
        <button type="button" className="st-done" onClick={() => done.current()}>
          Done
        </button>
      </header>

      <div className="plx-stage">
        <div
          className="plx-pic"
          style={{ ['--plx-shape' as string]: String(shape ?? 1) }}
          onPointerDown={(e) => {
            if (picked && !(e.target as HTMLElement).closest('.sp-stamp')) setPicked(null);
          }}
        >
          {url && (
            // eslint-disable-next-line @next/next/no-img-element -- the person's own file, on this device
            <img
              src={url}
              alt="The post’s first photo"
              draggable={false}
              onLoad={(e) => setShape(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 1)}
              onError={() => setUnshown(true)}
            />
          )}
          {ready && shownStamps.length > 0 && (
            <StampLayer stamps={shownStamps} valueOf={stampValue} ink="dry" selected={picked} onSelect={setPicked} onChange={setStamps} />
          )}
          {ready && <PlayEditLayer items={play} onChange={setPlay} />}
          {ready && (
            <DotEditLayer
              dots={dots}
              active={tool === 'dots'}
              selected={tool === 'dots' ? pickedDot : null}
              onAdd={(x, y) => {
                if (dots.length >= MAX_DOTS) return;
                const d = newDot(dots, x, y);
                setDots([...dots, d]);
                setPickedDot(d.id);
              }}
              onSelect={(id) => {
                setTool('dots');
                setMaking(null);
                setPickedDot(id);
              }}
              onMove={(id, x, y) => setDots((all) => all.map((d) => (d.id === id ? { ...d, x, y } : d)))}
            />
          )}
        </div>
      </div>

      <footer className="plx-foot">
        {unshown ? (
          <p className="st-hint" role="status">
            This photo can’t be shown here, so nothing can be placed on it.
          </p>
        ) : (
          <>
            <div className="plx-tools" role="group" aria-label="What to add">
              {TOOLS.map((t) => (
                <button
                  key={t.tool}
                  type="button"
                  className="st-chip"
                  aria-pressed={tool === t.tool}
                  onClick={() => {
                    setTool(t.tool);
                    setMaking(null);
                    setPicked(null);
                    if (t.tool !== 'dots') setPickedDot(null);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tool === 'stamp' && (
              <section className="plx-panel" aria-label="Stamps">
                <p className="st-tray-head">
                  <strong>Checked by Pantopus</strong>
                  <span>Nobody can type these</span>
                </p>
                {!point ? (
                  <p className="st-hint">Stamps need a place. Add a location to the post, then come back.</p>
                ) : preview.isPending ? (
                  <p className="st-hint" role="status">
                    Reading the place…
                  </p>
                ) : STAMP_KINDS.every((k) => stampValue(k) == null) ? (
                  <p className="st-hint">No stamps for this place yet.</p>
                ) : (
                  <div className="st-tray-stamps">
                    {STAMP_KINDS.filter((k) => stampValue(k) != null).map((k) => (
                      <button key={k} type="button" aria-pressed={shownStamps.some((st) => st.kind === k)} onClick={() => placeStamp(k)}>
                        <StampIcon kind={k} color={STAMP_TINT[k]} size={17} />
                        {k === 'postmark' ? 'Postmark' : stampLabel(k, stampValue(k))}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {tool === 'play' && (
              <section className="plx-panel" aria-label="Play">
                <p className="st-tray-head">
                  <strong>Play</strong>
                  <span>{making ? MAKERS.find((m) => m.kind === making)?.label : 'Things people can touch'}</span>
                </p>
                {making ? (
                  <PlayMaker
                    key={making}
                    kind={making}
                    taken={play}
                    onAdd={(item) => {
                      setMaking(null);
                      if (item) setPlay([...play, item]);
                    }}
                  />
                ) : (
                  <div className="st-tray-stamps st-tray-play">
                    {MAKERS.map((m) => (
                      <button key={m.kind} type="button" disabled={play.length >= MAX_PLAY} onClick={() => setMaking(m.kind)}>
                        <i aria-hidden="true" />
                        {m.label}
                      </button>
                    ))}
                    {play.length >= MAX_PLAY && <p className="st-hint">Up to {MAX_PLAY} on one post.</p>}
                  </div>
                )}
              </section>
            )}

            {tool === 'dots' && (
              <DotEditPanel
                dot={dots.find((d) => d.id === pickedDot) ?? null}
                count={dots.length}
                allowLink
                allowThing={aiOn}
                onChange={(d) => setDots(dots.map((x) => (x.id === d.id ? d : x)))}
                onRemove={(id) => {
                  setDots(dots.filter((x) => x.id !== id));
                  setPickedDot(null);
                }}
                onDone={() => setPickedDot(null)}
              />
            )}
          </>
        )}
      </footer>
    </div>,
    document.body,
  );
}
