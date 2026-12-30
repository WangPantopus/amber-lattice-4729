'use client';

// Recording sound in the Studio (Pulse, reinvented, phase 2; coord/CONTRACT.md §7e): Voice Spark (the person's own
// voice, up to 60 s), place sound (3 s) and a dot's whisper (3 s), from the browser's microphone as AAC in MP4 where
// the browser makes it (else WebM or Ogg), and sent after the Moment is made. Words are the person's own: heard by the
// browser where it can, or typed; their times are spread over the recording by length, as the web has no word timings
// of its own. Wind can be cleaned on this device when the person asks (a high-pass filter under the voice's range,
// before recording); a cleaned sound says so (§7e).

import { useEffect, useRef, useState } from 'react';
import { post } from '@pantopus/api/client';

export type SoundKind = 'voice' | 'place' | 'whisper';
export const SOUND_MAX_MS: Record<SoundKind, number> = { voice: 60_000, place: 3_000, whisper: 3_000 };

export interface Recording {
  blob: Blob;
  ms: number;
  url: string;
  /** Wind was cleaned from it on this device (sent as `cleaned`, shown to readers as "Wind cleaned"). */
  cleaned?: boolean;
}

// Wind is mostly rumble below the voice: two gentle high-pass steps at 120 Hz take it away and leave words and birds.
const WIND_CUT_HZ = 120;
function windless(stream: MediaStream) {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const out = ctx.createMediaStreamDestination();
  let node: AudioNode = source;
  for (let i = 0; i < 2; i++) {
    const cut = ctx.createBiquadFilter();
    cut.type = 'highpass';
    cut.frequency.value = WIND_CUT_HZ;
    cut.Q.value = 0.7071;
    node.connect(cut);
    node = cut;
  }
  node.connect(out);
  // Made in the tap on Record, but a browser may still start it paused: a paused one records silence.
  void ctx.resume();
  return { ctx, stream: out.stream };
}

function mime(): string {
  // AAC in MP4 first, where the browser makes it (Chrome, Edge, Safari), as the card greeting's recorder asks for: an
  // iPhone can't play WebM or Ogg, so a sound recorded here as one of those was silent there. Firefox makes only those;
  // the server takes all three.
  const options = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg'];
  return options.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) || '';
}

export function canRecord(): boolean {
  return typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && !!mime();
}

/** One recording at a time: start, stop (or it stops itself at the kind's length), and the result. */
export function useRecorder(kind: SoundKind, options: { keepResultOnUnmount?: boolean } = {}) {
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; started: number; timer: number; ctx?: AudioContext } | null>(null);
  const [state, setState] = useState<'idle' | 'asking' | 'recording'>('idle'),
    [elapsed, setElapsed] = useState(0),
    [error, setError] = useState('');
  const stateRef = useRef<'idle' | 'asking' | 'recording'>('idle');
  const setStatus = (next: 'idle' | 'asking' | 'recording') => {
    stateRef.current = next;
    setState(next);
  };
  const [result, setResult] = useState<Recording | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const keepOnUnmountRef = useRef(Boolean(options.keepResultOnUnmount));
  keepOnUnmountRef.current = Boolean(options.keepResultOnUnmount);
  useEffect(() => {
    if (state !== 'recording') return undefined;
    const t = setInterval(() => setElapsed(Date.now() - (rec.current?.started ?? Date.now())), 100);
    return () => clearInterval(t);
  }, [state]);
  // Whether the component is still on the page: a microphone answer or a recorder's last event can come after it left.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stateRef.current = 'idle';
      const live = rec.current;
      rec.current = null;
      if (!keepOnUnmountRef.current && resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
      if (!live) return;
      // Leaving mid-recording: the microphone goes off now, and nothing is kept of what was being recorded.
      window.clearTimeout(live.timer);
      live.recorder.ondataavailable = null;
      live.recorder.onstop = null;
      try {
        if (live.recorder.state !== 'inactive') live.recorder.stop();
      } catch {
        // Already stopped.
      }
      live.stream.getTracks().forEach((t) => t.stop());
      void live.ctx?.close().catch(() => undefined);
    };
  }, []);
  async function start(opts: { cleanWind?: boolean } = {}) {
    if (stateRef.current !== 'idle') return;
    setError('');
    setStatus('asking');
    let stream: MediaStream | null = null;
    let cleaned: ReturnType<typeof windless> = null;
    // The microphone and the wind filter, let go: after any failure, so neither is left on behind an error.
    const release = () => {
      stream?.getTracks().forEach((t) => t.stop());
      void cleaned?.ctx.close().catch(() => undefined);
    };
    try {
      // The sound as it was: no cleaning by the browser (anything cleaned would have to say so, §7e).
      stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: false, echoCancellation: false, autoGainControl: false } });
      // The person left while the browser was asking: the microphone it just gave is turned off again.
      if (!mounted.current) {
        release();
        return;
      }
      const mic = stream;
      cleaned = opts.cleanWind ? windless(mic) : null;
      const wind = cleaned;
      const type = mime();
      const recorder = new MediaRecorder(wind?.stream ?? mic, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        const started = rec.current?.started ?? Date.now();
        window.clearTimeout(rec.current?.timer);
        mic.getTracks().forEach((t) => t.stop());
        void wind?.ctx.close().catch(() => undefined);
        rec.current = null;
        if (!mounted.current) return;
        const ms = Math.min(SOUND_MAX_MS[kind], Date.now() - started);
        const blob = new Blob(chunks, { type: (recorder.mimeType || type).split(';')[0] });
        const nextUrl = URL.createObjectURL(blob);
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          resultUrlRef.current = nextUrl;
          return { blob, ms, url: nextUrl, ...(wind ? { cleaned: true } : {}) };
        });
        setStatus('idle');
      };
      // An MP4 is recorded in one piece, as the card greeting's recorder does; WebM and Ogg in pieces, as before.
      if (type.startsWith('audio/mp4')) recorder.start();
      else recorder.start(250);
      rec.current = {
        recorder,
        stream: mic,
        started: Date.now(),
        timer: window.setTimeout(() => recorder.state === 'recording' && recorder.stop(), SOUND_MAX_MS[kind]),
        ...(wind ? { ctx: wind.ctx } : {}),
      };
      setElapsed(0);
      setStatus('recording');
    } catch {
      release();
      if (!mounted.current) return;
      setStatus('idle');
      setError('The microphone isn’t available here. Allow it for this site and try again.');
    }
  }
  function stop() {
    if (rec.current?.recorder.state === 'recording') rec.current.recorder.stop();
  }
  function clear() {
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      resultUrlRef.current = null;
      return null;
    });
  }
  return { state, elapsed, error, result, start, stop, clear };
}

/** Typed (or heard) words with times spread over the recording by each word's length. */
export function timedWords(text: string, ms: number): { w: string; start_ms: number; end_ms: number }[] {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 200);
  const total = words.reduce((n, w) => n + w.length + 1, 0);
  const length = Math.max(0, Math.round(ms));
  // Each word's times come from where it starts and ends in the whole text, held inside the recording and never
  // going backwards. (Adding up each word's own rounded length drifted past the end of the recording, and a word
  // could start after it ended: the server then refused the voice, "words need their times, in order, inside the sound".)
  let before = 0;
  let last = 0;
  return words.map((w) => {
    const from = total ? Math.round((before / total) * length) : 0;
    before += w.length + 1;
    const to = total ? Math.round((before / total) * length) : 0;
    const start = Math.min(length, Math.max(last, from));
    const end = Math.min(length, Math.max(start, to));
    last = start;
    return { w, start_ms: start, end_ms: end };
  });
}

/** The file ending the server reads the recording's kind from: Ogg, MP4 or WebM. */
export function soundExtension(blob: Blob): 'ogg' | 'm4a' | 'webm' {
  if (blob.type.includes('ogg')) return 'ogg';
  return blob.type.includes('mp4') || blob.type.includes('m4a') ? 'm4a' : 'webm';
}

/** Sends a recording to the Moment just made (the author only, before it ends). */
export function uploadSound(
  momentId: string,
  rec: Recording,
  kind: SoundKind,
  extra: { dot?: string; words?: { w: string; start_ms: number; end_ms: number }[] } = {},
) {
  const data = new FormData();
  const ext = soundExtension(rec.blob);
  data.append('file', rec.blob, `${kind}.${ext}`);
  data.append('kind', kind);
  data.append('duration_ms', String(Math.max(1, Math.round(rec.ms))));
  if (extra.dot) data.append('dot', extra.dot);
  if (extra.words?.length) data.append('words', JSON.stringify(extra.words));
  if (rec.cleaned) data.append('cleaned', 'true');
  return post(`/api/reinvented/moments/${encodeURIComponent(momentId)}/sound`, data, { timeout: 120_000 });
}
