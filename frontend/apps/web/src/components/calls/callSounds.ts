'use client';

// The two sounds of a call, made here rather than loaded: the ring for the person called, and the tone the caller hears
// while the other side rings. A browser that wants a click first keeps them silent; the panel still shows.

type Sound = 'ring' | 'ringback';

let context: AudioContext | null = null;
let stopCurrent: (() => void) | null = null;

/** Called from a click, so the browser lets the tones play. */
export function unlockSounds() {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
  } catch { /* no Web Audio: a silent call panel */ }
}

function tone(ctx: AudioContext, out: GainNode, frequency: number, from: number, length: number, level: number) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0, from);
  gain.gain.linearRampToValueAtTime(level, from + 0.03);
  gain.gain.setValueAtTime(level, from + length - 0.08);
  gain.gain.linearRampToValueAtTime(0, from + length);
  oscillator.connect(gain).connect(out);
  oscillator.start(from);
  oscillator.stop(from + length);
}

export function playSound(sound: Sound) {
  stopSound();
  unlockSounds();
  const ctx = context;
  if (!ctx) return;
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const round = () => {
    const now = ctx.currentTime + 0.05;
    if (sound === 'ringback') {
      tone(ctx, out, 440, now, 2, 0.06);
      tone(ctx, out, 480, now, 2, 0.06);
    } else {
      [659, 784, 988, 784].forEach((frequency, i) => tone(ctx, out, frequency, now + i * 0.22, 0.32, 0.14));
    }
  };
  round();
  const timer = setInterval(round, sound === 'ringback' ? 6000 : 2400);
  stopCurrent = () => { clearInterval(timer); out.disconnect(); };
}

export function stopSound() {
  stopCurrent?.();
  stopCurrent = null;
}

/**
 * Rings in one tab only, however many are open: the first to hold the lock, until `until` settles. Without Web Locks every
 * tab rings.
 */
export function ringInOneTab(until: Promise<void>) {
  const ring = async () => {
    playSound('ring');
    await until;
    stopSound();
  };
  if (!navigator.locks) { void ring(); return; }
  let over = false;
  void until.then(() => { over = true; });
  void navigator.locks.request('pantopus-call-ring', async () => { if (!over) await ring(); }).catch(() => {});
}
