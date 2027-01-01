// ============================================================
// The night Home → Street → Town panorama the homepage's fixed stage shows between the Earth's views (sections 3–6:
// Home & Day, Mail & Cards, Businesses, Plans & Support Train). One 2D canvas; the camera's scale `u` moves it:
//
//   u = 1      one home, 15 m: the lit house fills the lower right, its windows throwing warm light onto the lawn
//   u = 1.25   the warm home window (Mail & Cards): the same home, the main window brightest
//   u = 2      the street, 300 m: houses, lamps, cyan shopfronts
//   u = 3      the town, 5 km: layered ridges with hundreds of gold homes and cyan businesses
//   u > 3.4    held at the town while HomeStage cross-fades to the Earth
//
// The zoom and the layout are the approved prototype's (docs/product/homepage-redesign/prototype/index.html,
// createHomeTownLayer), so the camera moves exactly as the founder saw it. What is new is the craft: horizon mist
// between the ridges, volumetric window light and glass glints, street lamps with pools of light, the house's porch
// lantern, door and mailbox, a faint telemetry grid on the ground, and a sky drawn once per size into its own canvas.
// Glows are pre-drawn sprites added with 'lighter', and lights are batched by colour, so a frame is a few hundred
// fills. HomeStage draws it only while it shows (its alpha above 0.01) and throttles it when the scale is still.
// ============================================================

export interface HomeTownStage {
  /** Sizes the canvas to `W` × `H` CSS pixels (drawn at up to 2× density). */
  resize(W: number, H: number): void;
  /** Draws the panorama at scale `u` and time `t` (seconds). `reduced` holds the lights still. */
  draw(u: number, t: number, reduced: boolean): void;
  dispose(): void;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const sstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Depth of the four ridges, far to near. At the town's scale every ridge zooms with the street (the prototype's
 * view); closer in, a ridge's zoom is the town's times (street zoom ÷ town zoom) to this power, so the hills stay on
 * the horizon behind the home instead of filling the sky.
 */
const RIDGE_DEPTH = [0.18, 0.24, 0.3, 0.36];

const GOLD = '255,200,103';
const WARM = '255,228,170';
const CYAN = '92,200,255';

/** The town panorama on `canvas`, or null where the browser gives no 2D context. */
export function createHomeTownStage(canvas: HTMLCanvasElement): HomeTownStage | null {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  // The prototype's seeded generator and seed, so the town is the same town on every visit.
  let seed = 20261217;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const stars = Array.from({ length: 260 }, () => ({
    x: rnd(),
    y: rnd() * 0.62,
    r: 0.4 + rnd() * 1.35,
    p: rnd() * 6.28,
    s: 0.6 + rnd() * 1.4,
    c: rnd() < 0.25 ? 0 : rnd() < 0.6 ? 1 : 2,
  }));
  const STAR_RGB = ['255,222,175', '220,234,255', '165,214,255'];

  interface Light { x: number; y: number; sz: number; b: number; p: number; c: 0 | 1 | 2; glow: boolean }
  interface Ridge { pts: Array<[number, number]>; lights: Light[]; col: string; base: number; amp: number }
  const ridges: Ridge[] = [];
  const ridgeCols = ['#070d20', '#0a122b', '#0d1736', '#111d42'];
  for (let i = 0; i < 4; i++) {
    const base = -(190 + i * 260);
    const amp = 75 + i * 42;
    const f1 = 1800 + i * 700, f2 = 640 + i * 220;
    const p1 = rnd() * 6, p2 = rnd() * 6;
    const yAt = (x: number) => base + amp * Math.sin(x / f1 + p1) + amp * 0.32 * Math.sin(x / f2 + p2);
    const pts: Array<[number, number]> = [];
    for (let x = -14000; x <= 14000; x += 200) pts.push([x, yAt(x)]);
    const lights = Array.from({ length: 340 }, (): Light => {
      const x = (rnd() - 0.5) * 24000;
      const isBiz = rnd() < 0.22;
      return {
        x,
        y: yAt(x) + 18 + rnd() * rnd() * 240,
        sz: 2.2 + rnd() * 3.8,
        b: 0.45 + rnd() * 0.55,
        p: rnd() * 6.28,
        c: isBiz ? 2 : rnd() < 0.5 ? 0 : 1,
        glow: rnd() < 0.16,
      };
    });
    ridges.push({ pts, lights, col: ridgeCols[i], base, amp });
  }
  ridges.reverse(); // far to near

  const street: Array<{ x: number; s: number; isShop: boolean; w: [boolean, boolean, boolean]; p: number }> = [];
  for (let k = -10; k <= 10; k++) {
    if (k === 0) continue;
    const x = k * 210 + (rnd() - 0.5) * 28;
    const isShop = Math.abs(k) === 2 || Math.abs(k) === 5;
    street.push({ x, s: 0.8 + rnd() * 0.34, isShop, w: [rnd() < 0.78, rnd() < 0.62, rnd() < 0.58], p: rnd() * 6.28 });
  }
  // A lamp between every other pair of houses, never in front of the lit home.
  const lamps = Array.from({ length: 10 }, (_, i) => (i - 4.5) * 420 + 105).filter((x) => Math.abs(x) > 160);

  // Pre-drawn glows (radial falloff), added with 'lighter'.
  const sprite = (rgb: string, core: number) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, `rgba(${rgb},1)`);
      gr.addColorStop(core, `rgba(${rgb},0.36)`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }
    return c;
  };
  const glowGold = sprite(GOLD, 0.3), glowWarm = sprite(WARM, 0.22), glowCyan = sprite(CYAN, 0.3);

  // The sky, drawn once per size.
  const skyLayer = document.createElement('canvas');
  let W = 1, H = 1, dpr = 1;

  function paintSky() {
    skyLayer.width = canvas.width;
    skyLayer.height = canvas.height;
    const g = skyLayer.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#02050f');
    sky.addColorStop(0.45, '#071029');
    sky.addColorStop(0.76, '#101d44');
    sky.addColorStop(1, '#040814');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    // the cyan–violet horizon glow
    const neb = g.createRadialGradient(W * 0.72, H * 0.54, 10, W * 0.72, H * 0.54, Math.max(W, H) * 0.62);
    neb.addColorStop(0, 'rgba(92, 200, 255, 0.14)');
    neb.addColorStop(0.42, 'rgba(99, 102, 241, 0.09)');
    neb.addColorStop(1, 'rgba(2, 4, 10, 0)');
    g.fillStyle = neb;
    g.fillRect(0, 0, W, H);
    // a faint band of the Milky Way rising to the right
    g.save();
    g.translate(W * 0.42, H * 0.2);
    g.rotate(-0.42);
    g.scale(1, 0.16);
    const band = g.createRadialGradient(0, 0, 0, 0, 0, Math.max(W, H) * 0.7);
    band.addColorStop(0, 'rgba(178, 186, 236, 0.075)');
    band.addColorStop(0.5, 'rgba(130, 140, 214, 0.035)');
    band.addColorStop(1, 'rgba(60, 70, 140, 0)');
    g.fillStyle = band;
    g.fillRect(-Math.max(W, H), -Math.max(W, H), 2 * Math.max(W, H), 2 * Math.max(W, H));
    g.restore();
    // a thin aurora sheen low over the hills
    const sheen = g.createLinearGradient(0, H * 0.3, 0, H * 0.62);
    sheen.addColorStop(0, 'rgba(56, 189, 248, 0)');
    sheen.addColorStop(0.55, 'rgba(56, 189, 248, 0.035)');
    sheen.addColorStop(1, 'rgba(129, 140, 248, 0)');
    g.fillStyle = sheen;
    g.fillRect(0, H * 0.3, W, H * 0.32);
    // dim, still background stars for depth
    let s2 = 7341;
    const r2 = () => {
      s2 = (Math.imul(s2, 1664525) + 1013904223) >>> 0;
      return s2 / 4294967296;
    };
    g.fillStyle = 'rgb(210, 224, 255)';
    for (let i = 0; i < 420; i++) {
      const x = r2() * W, y = r2() * H * 0.66, a = 0.12 + r2() * 0.3, s = 0.5 + r2() * 0.7;
      g.globalAlpha = a;
      g.fillRect(x, y, s, s);
    }
    g.globalAlpha = 1;
  }

  function resize(w: number, h: number) {
    W = Math.max(1, w);
    H = Math.max(1, h);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    paintSky();
  }

  function draw(u: number, t: number, reduced: boolean) {
    const c = ctx as CanvasRenderingContext2D;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.drawImage(skyLayer, 0, 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    // twinkling stars above the ridges, batched by colour
    for (let ci = 0; ci < 3; ci++) {
      c.fillStyle = `rgb(${STAR_RGB[ci]})`;
      for (const s of stars) {
        if (s.c !== ci) continue;
        const tw = reduced ? 0.85 : 0.55 + 0.45 * Math.sin(t * s.s + s.p);
        c.globalAlpha = tw * 0.88;
        if (s.r < 1.1) c.fillRect(s.x * W - s.r, s.y * H - s.r, s.r * 2, s.r * 2);
        else {
          c.beginPath();
          c.arc(s.x * W, s.y * H, s.r, 0, 6.283);
          c.fill();
        }
      }
    }
    c.globalAlpha = 1;

    // The camera: the prototype's three keyed scales, interpolated in log space.
    const uc = clamp(u, 0.85, 3.4);
    const narrow = W < 960;
    const K = [
      Math.min((narrow ? 0.65 : 0.34) * W, 0.48 * H) / 115, // u = 1, one home
      W / (narrow ? 860 : 1420), //                            u = 2, the street
      W / (narrow ? 5600 : 9600), //                           u = 3, the town
      W / 24000,
    ];
    const idx = clamp(Math.floor(uc - 1), 0, 2);
    const f = clamp(uc - 1 - idx, 0, 1);
    const k = Math.exp(lerp(Math.log(K[idx]), Math.log(K[idx + 1]), f));
    const Ax = (narrow ? 0.5 : 0.74) * W;
    const Ay = (narrow ? 0.76 : 0.78) * H;
    const Fy = lerp(-40, -340, sstep(1, 3.2, uc));
    const X = (x: number) => Ax + x * k;
    const Y = (y: number) => Ay + (y - Fy) * k;
    const x0 = -Ax / k, x1 = (W - Ax) / k;
    const kTown = K[2];
    const streetAmt = sstep(0.12, 0.4, k); // houses and lamps fade out as the town takes over
    const warm = clamp(1 - Math.abs(uc - 1.25) * 3, 0, 1); // the Mail & Cards hold: the main window brightest

    const glow = (img: HTMLCanvasElement, x: number, y: number, rad: number, a: number, sy = 1) => {
      if (a <= 0.003) return;
      const r = rad * k;
      c.globalAlpha = Math.min(1, a);
      c.drawImage(img, X(x) - r, Y(y) - r * sy, 2 * r, 2 * r * sy);
    };

    // far to near: ridge, its lights, then the mist in front of it
    const ground0 = Y(0);
    ridges.forEach((r, ri) => {
      // this ridge's own zoom, measured up from the street's ground line
      const kr = k <= kTown ? k : kTown * Math.pow(k / kTown, RIDGE_DEPTH[ri]);
      const RX = (x: number) => Ax + x * kr;
      const RY = (y: number) => ground0 + y * kr;
      const rx0 = -Ax / kr, rx1 = (W - Ax) / kr;
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      c.fillStyle = r.col;
      c.beginPath();
      let started = false, lastX = 0;
      for (const [x, y] of r.pts) {
        if (x < rx0 - 300 || x > rx1 + 300) continue;
        if (!started) {
          c.moveTo(RX(x), H + 2);
          c.lineTo(RX(x), RY(y));
          started = true;
        } else c.lineTo(RX(x), RY(y));
        lastX = x;
      }
      if (started) {
        c.lineTo(RX(lastX), H + 2);
        c.closePath();
        c.fill();
      }

      // lights, by colour: gold homes, warm homes, cyan businesses
      const rgbs = [GOLD, WARM, CYAN];
      for (let ci = 0; ci < 3; ci++) {
        c.fillStyle = `rgb(${rgbs[ci]})`;
        for (const l of r.lights) {
          if (l.c !== ci || l.x < rx0 || l.x > rx1) continue;
          const py = RY(l.y);
          if (py < -6 || py > H + 6) continue;
          const sz = Math.max(l.sz * kr, 1.35);
          const tw = reduced ? 1 : 0.7 + 0.3 * Math.sin(t * 1.4 + l.p);
          c.globalAlpha = l.b * tw;
          c.fillRect(RX(l.x) - sz / 2, py - sz / 2, sz, sz * 0.85);
        }
      }
      // a soft bloom on some of them
      c.globalCompositeOperation = 'lighter';
      for (const l of r.lights) {
        if (!l.glow || l.x < rx0 || l.x > rx1) continue;
        const py = RY(l.y);
        if (py < -20 || py > H + 20) continue;
        const tw = reduced ? 1 : 0.7 + 0.3 * Math.sin(t * 1.4 + l.p);
        const rad = Math.max(l.sz * 3.2 * kr, 5);
        c.globalAlpha = Math.min(1, 0.22 * l.b * tw);
        c.drawImage(l.c === 2 ? glowCyan : glowGold, RX(l.x) - rad, py - rad, rad * 2, rad * 2);
      }

      // horizon mist settling in the valley in front of this ridge
      c.globalCompositeOperation = 'source-over';
      const mistY = RY(r.base + r.amp * 0.9);
      const mistH = Math.max(40, (90 + ri * 30) * kr);
      if (mistY - mistH < H && mistY + mistH > 0) {
        const drift = reduced ? 0 : Math.sin(t * 0.05 + ri) * 0.02;
        const mg = c.createLinearGradient(0, mistY - mistH, 0, mistY + mistH);
        mg.addColorStop(0, 'rgba(70, 92, 170, 0)');
        mg.addColorStop(0.5, `rgba(74, 96, 178, ${(0.1 + ri * 0.018 + drift).toFixed(3)})`);
        mg.addColorStop(1, 'rgba(40, 56, 120, 0)');
        c.globalAlpha = 1;
        c.fillStyle = mg;
        c.fillRect(0, mistY - mistH, W, mistH * 2);
      }
    });

    // the ground, its cyan horizon line and a faint telemetry grid
    const groundY = (x: number) => 6 * Math.sin(x / 520 + 1) + 3 * Math.sin(x / 190);
    const step = Math.max(40, (x1 - x0) / 100);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.fillStyle = '#040814';
    c.beginPath();
    c.moveTo(-2, H + 2);
    for (let x = x0 - step; x <= x1 + step; x += step) c.lineTo(X(x), Y(groundY(x)));
    c.lineTo(W + 2, H + 2);
    c.closePath();
    c.fill();

    c.strokeStyle = 'rgba(92, 200, 255, 0.22)';
    c.lineWidth = 1;
    c.beginPath();
    let first = true;
    for (let x = x0 - step; x <= x1 + step; x += step) {
      const px = X(x), py = Y(groundY(x));
      if (first) c.moveTo(px, py);
      else c.lineTo(px, py);
      first = false;
    }
    c.stroke();

    const horizon = Y(0);
    if (streetAmt > 0.01 && horizon < H) {
      const shimmer = reduced ? 1 : 0.85 + 0.15 * Math.sin(t * 0.7);
      const depth = H - horizon;
      c.lineWidth = 1;
      // receding rows
      for (let i = 1; i <= 9; i++) {
        const y = horizon + depth * Math.pow(i / 9, 2.1);
        c.strokeStyle = `rgba(92, 200, 255, ${(0.055 * streetAmt * shimmer * (1 - i / 12)).toFixed(3)})`;
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(W, y);
        c.stroke();
      }
      // lines running to a vanishing point on the horizon behind the home
      c.strokeStyle = `rgba(92, 200, 255, ${(0.045 * streetAmt * shimmer).toFixed(3)})`;
      c.beginPath();
      for (let i = -14; i <= 14; i++) {
        c.moveTo(Ax + i * 18, horizon);
        c.lineTo(Ax + i * W * 0.16, H + 2);
      }
      c.stroke();
    }

    // street lamps and their pools of light
    if (streetAmt > 0.01) {
      for (const lx of lamps) {
        if (lx < x0 - 200 || lx > x1 + 200) continue;
        const gy = groundY(lx);
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = streetAmt;
        c.fillStyle = '#0b1330';
        c.fillRect(X(lx) - Math.max(1, 1.6 * k), Y(gy - 78), Math.max(1.4, 3.2 * k), 78 * k);
        c.fillRect(X(lx) - Math.max(1, 1.6 * k), Y(gy - 78), Math.max(2, 14 * k), Math.max(1, 2.4 * k));
        c.globalCompositeOperation = 'lighter';
        glow(glowWarm, lx + 12, gy - 76, 30, 0.75 * streetAmt);
        glow(glowGold, lx + 12, gy, 120, 0.16 * streetAmt, 0.22); // the pool on the pavement
      }
    }

    function pane(wx: number, wy: number, w: number, h: number, s: number, hx: number, gy: number, on: boolean, main: boolean) {
      const px = (x: number) => hx + x * s, py = (y: number) => gy + y * s;
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      if (!on) {
        c.fillStyle = '#0e1633';
        c.fillRect(X(px(wx)), Y(py(wy)), w * s * k, h * s * k);
        return;
      }
      // volumetric light: a beam falling from the window onto the lawn
      if (k > 0.35) {
        const top = Y(py(wy + h)), bottom = Y(gy + 2);
        if (bottom > top + 2) {
          const l0 = X(px(wx)), r0 = X(px(wx + w));
          const spread = (r0 - l0) * (main ? 1.5 : 0.9);
          const beam = c.createLinearGradient(0, top, 0, bottom + (bottom - top) * 0.6);
          beam.addColorStop(0, `rgba(${GOLD},${main ? 0.2 + 0.08 * warm : 0.1})`);
          beam.addColorStop(1, `rgba(${GOLD},0)`);
          c.globalCompositeOperation = 'lighter';
          c.fillStyle = beam;
          c.beginPath();
          c.moveTo(l0, top);
          c.lineTo(r0, top);
          c.lineTo(r0 + spread, bottom + (bottom - top) * 0.6);
          c.lineTo(l0 - spread * 0.4, bottom + (bottom - top) * 0.6);
          c.closePath();
          c.fill();
        }
      }
      c.globalCompositeOperation = 'lighter';
      glow(glowGold, px(wx + w / 2), py(wy + h / 2), (main ? 160 + 40 * warm : 72) * s, main ? 0.34 + 0.16 * warm : 0.18);
      c.globalCompositeOperation = 'source-over';
      const wg = c.createLinearGradient(0, Y(py(wy)), 0, Y(py(wy + h)));
      wg.addColorStop(0, '#fff0c2');
      wg.addColorStop(1, '#f5a638');
      c.fillStyle = wg;
      c.fillRect(X(px(wx)), Y(py(wy)), w * s * k, h * s * k);
      if (k > 0.7) {
        // mullions, and a glint on the glass
        c.fillStyle = '#0a1024';
        c.fillRect(X(px(wx + w / 2 - 0.7)), Y(py(wy)), 1.4 * s * k, h * s * k);
        c.fillRect(X(px(wx)), Y(py(wy + h / 2 - 0.6)), w * s * k, 1.3 * s * k);
        c.fillStyle = 'rgba(255,255,255,0.16)';
        c.beginPath();
        c.moveTo(X(px(wx + 2)), Y(py(wy + h - 2)));
        c.lineTo(X(px(wx + w * 0.42)), Y(py(wy + 2)));
        c.lineTo(X(px(wx + w * 0.42 + 3)), Y(py(wy + 2)));
        c.lineTo(X(px(wx + 5)), Y(py(wy + h - 2)));
        c.closePath();
        c.fill();
      }
    }

    function house(hx: number, gy: number, s: number, lit: [boolean, boolean, boolean], hero: boolean, shop: boolean, alpha: number) {
      const px = (x: number) => hx + x * s, py = (y: number) => gy + y * s;
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = alpha;
      c.fillStyle = hero ? '#070c1c' : '#060a17';
      c.beginPath();
      if (shop) {
        c.rect(X(px(-64)), Y(py(-106)), 128 * s * k, 110 * s * k);
      } else {
        c.moveTo(X(px(-76)), Y(py(4)));
        c.lineTo(X(px(-76)), Y(py(-72)));
        c.lineTo(X(px(0)), Y(py(-126)));
        c.lineTo(X(px(76)), Y(py(-72)));
        c.lineTo(X(px(76)), Y(py(4)));
        c.closePath();
        if (hero) {
          c.rect(X(px(76)), Y(py(-58)), 74 * s * k, 62 * s * k); // the lower wing
          c.rect(X(px(34)), Y(py(-138)), 16 * s * k, 40 * s * k); // the chimney
        }
      }
      c.fill();

      // the roofline catching cold starlight
      if (k > 0.25) {
        c.strokeStyle = shop ? 'rgba(92,200,255,0.42)' : 'rgba(175,205,255,0.34)';
        c.lineWidth = Math.max(1, 1.1 * k * s);
        c.beginPath();
        if (shop) {
          c.moveTo(X(px(-64)), Y(py(-106)));
          c.lineTo(X(px(64)), Y(py(-106)));
        } else {
          c.moveTo(X(px(-80)), Y(py(-68)));
          c.lineTo(X(px(0)), Y(py(-126)));
          c.lineTo(X(px(80)), Y(py(-68)));
          if (hero) {
            c.moveTo(X(px(76)), Y(py(-58)));
            c.lineTo(X(px(152)), Y(py(-58)));
          }
        }
        c.stroke();
      }

      if (shop) {
        c.globalCompositeOperation = 'lighter';
        glow(glowCyan, hx, gy - 42 * s, 90 * s, 0.24 * alpha);
        glow(glowCyan, hx, gy + 2, 150 * s, 0.12 * alpha, 0.2);
        c.globalCompositeOperation = 'source-over';
        c.fillStyle = 'rgba(130, 224, 255, 0.82)';
        c.fillRect(X(px(-48)), Y(py(-56)), 96 * s * k, 32 * s * k);
        c.fillStyle = 'rgba(255, 200, 103, 0.72)';
        c.fillRect(X(px(-44)), Y(py(-86)), 26 * s * k, 16 * s * k);
        c.fillRect(X(px(16)), Y(py(-86)), 26 * s * k, 16 * s * k);
        return;
      }

      const wins: Array<[number, number]> = [[-48, -58], [16, -58], [-48, -28]];
      wins.forEach(([wx, wy], i) => pane(wx, wy, 28, 20, s, hx, gy, hero ? i !== 2 : lit[i], hero && i === 1));

      if (hero) {
        pane(96, -40, 34, 22, s, hx, gy, true, false); // the wing's window
        // the porch: a lit door and the lantern beside it
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = 1;
        const door = c.createLinearGradient(0, Y(py(-34)), 0, Y(py(2)));
        door.addColorStop(0, '#ffcf7a');
        door.addColorStop(1, '#c9771f');
        c.fillStyle = door;
        c.fillRect(X(px(-6)), Y(py(-34)), 18 * s * k, 36 * s * k);
        c.fillStyle = '#0a1024';
        c.fillRect(X(px(-20)), Y(py(-40)), 46 * s * k, 4 * s * k); // the porch roof
        c.globalCompositeOperation = 'lighter';
        const flicker = reduced ? 1 : 0.92 + 0.08 * Math.sin(t * 6.1) * Math.sin(t * 2.3);
        glow(glowWarm, px(-16), py(-30), 26 * s, 0.9 * flicker);
        glow(glowGold, px(4), py(2), 120 * s, 0.2, 0.25); // the door's light on the path
        // the mailbox at the end of the path
        if (k > 0.5) {
          c.globalCompositeOperation = 'source-over';
          c.fillStyle = '#0b1330';
          c.fillRect(X(px(-122)), Y(py(-26)), 3 * s * k, 28 * s * k);
          c.fillRect(X(px(-131)), Y(py(-34)), 21 * s * k, 10 * s * k);
          c.fillStyle = 'rgba(255, 200, 103, 0.9)';
          c.fillRect(X(px(-112)), Y(py(-40)), 2 * s * k, 7 * s * k);
        }
      }
    }

    if (k > 0.1) {
      for (const o of street) {
        if (o.x < x0 - 200 || o.x > x1 + 200) continue;
        house(o.x, groundY(o.x), o.s, o.w, false, o.isShop, 1);
      }
      house(0, groundY(0), 1.08, [true, true, false], true, false, 1);
    }
    if (k < 0.14) {
      // at the town's scale the home is one bright point
      const a = sstep(0.14, 0.08, k);
      c.globalCompositeOperation = 'lighter';
      glow(glowGold, 0, -50, 900, 0.28 * a);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = a;
      c.fillStyle = '#ffe5a3';
      c.fillRect(X(0) - 2, Y(-50) - 2, 4, 4);
    }

    // a low haze over the foreground so the page's glass panels sit on depth, not a hard ground line
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    const fog = c.createLinearGradient(0, H * 0.82, 0, H);
    fog.addColorStop(0, 'rgba(4, 8, 20, 0)');
    fog.addColorStop(1, 'rgba(4, 8, 20, 0.55)');
    c.fillStyle = fog;
    c.fillRect(0, H * 0.82, W, H * 0.18);
  }

  return {
    resize,
    draw,
    dispose() {
      skyLayer.width = skyLayer.height = 0;
      canvas.width = canvas.height = 0;
    },
  };
}
