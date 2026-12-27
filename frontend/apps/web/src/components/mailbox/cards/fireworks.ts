/**
 * Fireworks over the street on a New Year card's page (NewYearNight), drawn as the card's own picture draws them: rays
 * that open from the middle with a dot at each tip, then fade. A busy start, then one now and then, then a quiet sky, so
 * a page left open doesn't run a phone down. With less motion asked for, a few hang still in the sky instead.
 */
const COLORS = ['#f6d783', '#f2947a', '#cfe6f3', '#f7b6c4', '#8fd0a8', '#ffeec2'];
/** How long a burst opens and fades, and how long a rocket climbs first (ms). */
const OPENS_MS = 1700;
const CLIMBS_MS = 620;

type Burst = { at: number; x: number; y: number; size: number; color: string; rays: number; turn: number; climbs: boolean };

const between = (low: number, high: number) => low + Math.random() * (high - low);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

function drawBurst(ctx: CanvasRenderingContext2D, burst: Burst, t: number, alpha: number) {
  const reach = easeOut(Math.min(1, t * 1.25));
  const hollow = easeOut(Math.max(0, Math.min(1, t * 1.25 - 0.18)));
  ctx.save();
  ctx.translate(burst.x, burst.y + t * t * burst.size * 0.16);
  ctx.rotate(burst.turn);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = burst.color;
  ctx.fillStyle = burst.color;
  ctx.lineCap = 'round';
  for (let i = 0; i < burst.rays * 2; i += 1) {
    const long = i % 2 === 0;
    const angle = (Math.PI * i) / burst.rays;
    const length = burst.size * (long ? 1 : 0.68);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const from = length * 0.86 * hollow * 0.62;
    const to = length * 0.86 * reach;
    if (to - from > 1) {
      ctx.lineWidth = Math.max(1.2, burst.size * 0.028) * (1 - t * 0.45);
      ctx.beginPath();
      ctx.moveTo(cos * from, sin * from);
      ctx.lineTo(cos * to, sin * to);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cos * length * reach, sin * length * reach, Math.max(1.1, burst.size * 0.026), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Starts them on this canvas and answers how to stop. `welcome`: midnight struck while the page was open, the long show;
 * otherwise a short one, for someone arriving after it.
 */
export function startFireworks(canvas: HTMLCanvasElement, { welcome }: { welcome: boolean }): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const show = welcome ? { busy: 14_000, ends: 70_000 } : { busy: 5_000, ends: 16_000 };
  let width = 0;
  let height = 0;
  let frame = 0;
  let bursts: Burst[] = [];
  const began = performance.now();
  let next = began;
  let opened = !welcome;

  const size = () => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (still) drawStill();
  };
  // To either side of the envelope and its words, never behind them.
  const place = () => {
    const room = width / 2 - Math.min(width * 0.3, 230);
    return { x: Math.random() < 0.5 ? between(width * 0.02, room) : between(width - room, width * 0.98), y: height * between(0.06, 0.62) };
  };
  const launch = (at: number, climbs: boolean): Burst => ({
    at, climbs, ...place(), size: between(0.12, 0.22) * Math.min(620, Math.max(width, 340)), color: COLORS[Math.floor(Math.random() * COLORS.length)],
    rays: Math.random() < 0.5 ? 7 : 9, turn: Math.random() * Math.PI,
  });
  function drawStill() {
    ctx!.clearRect(0, 0, width, height);
    ([[0.16, 0.14, 0.15, 0], [0.84, 0.1, 0.13, 1], [0.9, 0.42, 0.1, 2], [0.08, 0.46, 0.09, 3]] as const).forEach(([x, y, s, c]) => {
      drawBurst(ctx!, { at: 0, climbs: false, x: width * x, y: height * y, size: s * Math.min(620, Math.max(width, 340)), color: COLORS[c], rays: 8, turn: c }, 0.36, 0.9);
    });
  }
  const draw = (now: number) => {
    frame = 0;
    const since = now - began;
    if (since < show.ends && now >= next) {
      // Midnight itself: several at once, already open.
      if (!opened) bursts.push(launch(now, false), launch(now + 120, false), launch(now + 260, false));
      else bursts.push(launch(now, true));
      opened = true;
      next = now + (since < show.busy ? between(180, 480) : between(1500, 3000));
    }
    ctx.clearRect(0, 0, width, height);
    bursts = bursts.filter((burst) => now - burst.at < OPENS_MS + (burst.climbs ? CLIMBS_MS : 0));
    for (const burst of bursts) {
      const age = now - burst.at;
      if (age < 0) continue;
      if (burst.climbs && age < CLIMBS_MS) {
        const t = easeOut(age / CLIMBS_MS);
        const y = height - (height - burst.y) * t;
        ctx.globalAlpha = 0.7 * (1 - t * 0.6);
        ctx.strokeStyle = burst.color;
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(burst.x, y);
        ctx.lineTo(burst.x, y + 26 * (1 - t) + 4);
        ctx.stroke();
        ctx.globalAlpha = 1;
        continue;
      }
      const t = (age - (burst.climbs ? CLIMBS_MS : 0)) / OPENS_MS;
      drawBurst(ctx, burst, t, t < 0.45 ? 1 : 1 - (t - 0.45) / 0.55);
    }
    if (since < show.ends || bursts.length) frame = window.requestAnimationFrame(draw);
  };
  // A tab in the background gets no frames; coming back, the show goes on from where the clock is.
  size();
  if (!still) frame = window.requestAnimationFrame(draw);
  window.addEventListener('resize', size);
  return () => {
    window.removeEventListener('resize', size);
    if (frame) window.cancelAnimationFrame(frame);
    ctx.clearRect(0, 0, width, height);
  };
}
