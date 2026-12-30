// Swiping up in the small list opens it (Pulse step 1, A1; founder, December 21, 2026). At half a drag up that starts
// anywhere on the list lifts the sheet with the finger, and once it is open the same drag scrolls the list; turned back
// down, it goes the same way back. A wheel or a trackpad down over the small list does the same. The sheet decides where it
// rests (PulseSheet), and an open list is the browser's own scroll again from the next touch on.
//
// While the list is small its drags up and down are the page's own, and the browser is told so before a finger lands
// (`data-pull`: `touch-action` in pulse.css). Taking the touches as they come was not enough in Safari, which reports the
// smallest wobble of a finger (Chrome doesn't): held back from its first move, a tap that wobbled got no click; held back once
// it was clearly a drag, Safari's own scroll had often begun too, and the list went twice as far as the finger. A drag
// sideways on a strip, and one on a field being written in, stay the browser's.

/** How long a pause before letting go counts as no fling, in milliseconds. */
const PAUSE_MS = 90;
/** Movement before a press counts as a drag rather than a tap. */
const SLOP_PX = 6;
/** A wheel's travel that opens the list once it stops, and how long without one counts as stopped. */
const WHEEL_OPENS_PX = 24;
const WHEEL_STOP_MS = 140;
/** What is left of a glide's speed after a millisecond, and the speed it ends at (px per ms). */
const GLIDE_KEEPS = 0.998;
const GLIDE_ENDS = 0.03;

export interface PullSheet {
  /** How far below open the sheet rests at half, in pixels; null while a pull isn't this list's (another rest, a panel). */
  from(): number | null;
  /** Draws the sheet this far below open, with no animation. */
  place(offset: number): void;
  /** Let go this far below open, at this speed (px per ms, up is negative): the sheet goes to its rest. */
  letGo(offset: number, speed: number): void;
}

/** What takes every drag itself: the field being written in, or anything that keeps its touches from the browser. */
function dragsItself(target: EventTarget | null, list: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== list; el = el.parentElement) {
    if (el.matches('input:focus:not([type="range"]), textarea:focus, [contenteditable="true"]:focus')) return true;
    if (getComputedStyle(el).touchAction === 'none') return true;
  }
  return false;
}
/** Where a drag sideways does something: a strip that scrolls ("Alive right now"), a slider, a video's or a sound's controls. */
function inStrip(target: EventTarget | null, list: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== list; el = el.parentElement) {
    if (el.matches('input[type="range"], [role="slider"], video[controls], audio')) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/**
 * Listens on the list. `arm` says whether a pull may begin (the sheet is at half): only then are its drags the page's own and
 * its moves listened to, so an open list scrolls as the browser has it. `off` lets everything go.
 */
export function pullList(list: HTMLElement, sheet: PullSheet): { arm(on: boolean): void; off(): void } {
  let touch: { id: number; from: EventTarget | null; x: number; y: number; strip: boolean; on: boolean; base: number; top: number; at: number; trail: { y: number; t: number }[] } | null = null;
  let glide = 0;
  // Until when a click is the end of a drag, not a tap; and whether this touch only stopped a glide.
  let swallow = 0;
  let stopped = false;
  const still = () => {
    cancelAnimationFrame(glide);
    glide = 0;
  };

  /**
   * The list or the sheet, `up` pixels from where the pull began; answers how far it could not go. The page can scroll the
   * list itself meanwhile (a new area's rows came, and the one in view was kept in its place): the pull goes on from there.
   */
  const go = (pull: { base: number; top: number; at: number }, up: number): number => {
    const { base } = pull;
    pull.top += list.scrollTop - pull.at;
    const { top } = pull;
    sheet.place(Math.max(0, base - Math.max(0, up)));
    const want = up < 0 ? top + up : top + Math.max(0, up - base);
    list.scrollTop = Math.max(0, want);
    pull.at = list.scrollTop;
    return up < 0 ? Math.min(0, want) : Math.max(0, want - pull.at - 1);
  };

  const onStart = (e: TouchEvent) => {
    stopped = !!glide;
    // The click that ends a drag has come by now: the next one is a tap.
    swallow = 0;
    still();
    const base = sheet.from();
    // A second finger: a pinch, never a pull.
    if (touch?.on && e.touches.length > 1) return end(true);
    touch = null;
    if (base == null || e.touches.length !== 1 || dragsItself(e.target, list)) return;
    const t = e.touches[0];
    touch = { id: t.identifier, from: e.target, x: t.clientX, y: t.clientY, strip: inStrip(e.target, list), on: false, base, top: list.scrollTop, at: list.scrollTop, trail: [] };
    follow(e.target);
  };
  // A touch stays with what it began on, in the page or not: when its row leaves the list (read again meanwhile), nothing
  // of it reaches the list any more, and the sheet would hang where it was. Heard there, once it is out of the list.
  let unfollow = () => {};
  const follow = (on: EventTarget | null) => {
    unfollow();
    if (!(on instanceof Element)) return;
    const gone = (then: (e: TouchEvent) => void) => (e: Event) => {
      if (!list.contains(on)) then(e as TouchEvent);
    };
    const [moved, ended, cancelled] = [gone((e) => onMove(e)), gone((e) => onEnd(e)), gone(() => onCancel())];
    on.addEventListener('touchmove', moved, { passive: false });
    on.addEventListener('touchend', ended);
    on.addEventListener('touchcancel', cancelled);
    unfollow = () => {
      unfollow = () => {};
      on.removeEventListener('touchmove', moved);
      on.removeEventListener('touchend', ended);
      on.removeEventListener('touchcancel', cancelled);
    };
  };
  const onMove = (e: TouchEvent) => {
    const g = touch;
    const t = g && [...e.changedTouches].find((x) => x.identifier === g.id);
    if (!g || !t) return;
    if (!g.on) {
      const up = g.y - t.clientY,
        side = Math.abs(t.clientX - g.x);
      // Too little to tell: a tap wobbles as much.
      if (Math.hypot(up, side) < SLOP_PX) return;
      // Sideways: the strip's from here on. (Elsewhere nothing goes sideways, so a drag that begins askew, as a thumb's does,
      // is still a drag up.) Up or down is the page's own even when the browser no longer lets a move be held back: Chrome stops
      // asking once a first move too small to tell went by (a slow start), and scrolls nothing itself here (`data-pull`).
      if (side > (g.strip ? 1 : 2) * Math.abs(up)) {
        touch = null;
        unfollow();
        return;
      }
      if (e.cancelable) e.preventDefault();
      g.on = true;
      // The press ends here, as it does when the browser's own scroll begins: a Live Photo held under the finger would play.
      if (!g.strip) g.from?.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }));
      // From where the finger is now, so nothing jumps by the slop.
      g.y = t.clientY;
      g.top = g.at = list.scrollTop;
      g.trail = [{ y: t.clientY, t: e.timeStamp }];
      return;
    }
    if (e.cancelable) e.preventDefault();
    // The end of the list is as far as it goes: a finger that turns back is followed at once.
    g.y -= go(g, g.y - t.clientY);
    g.trail.push({ y: t.clientY, t: e.timeStamp });
    if (g.trail.length > 6) g.trail.shift();
  };
  const end = (cancelled: boolean, at = 0) => {
    const g = touch;
    touch = null;
    unfollow();
    if (!g?.on) return;
    // The click that can follow a drag is not a tap on the card it began on.
    swallow = Date.now() + 400;
    const first = g.trail[0],
      last = g.trail[g.trail.length - 1];
    const speed = cancelled || last.t <= first.t || at - last.t > PAUSE_MS ? 0 : (last.y - first.y) / (last.t - first.t);
    const offset = g.base - (g.y - last.y);
    const open = offset <= 0;
    sheet.letGo(open ? 0 : Math.min(g.base, offset), open ? 0 : speed);
    // The list goes on by itself where the fling was the list's: open, or down with the sheet at its rest.
    const flung = open ? Math.abs(speed) > 0.2 : offset >= g.base && speed > 0.2;
    if (flung && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) glideOn(-speed);
  };
  /** The list goes on by itself after a flick, slowing down as a phone's own scroll does. */
  const glideOn = (speed: number) => {
    let v = speed,
      was = performance.now(),
      top = list.scrollTop;
    const step = (now: number) => {
      const ms = Math.min(40, now - was);
      was = now;
      top += v * ms;
      v *= GLIDE_KEEPS ** ms;
      list.scrollTop = top;
      if (Math.abs(v) < GLIDE_ENDS || Math.abs(list.scrollTop - top) > 2) return still();
      glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  };
  const onEnd = (e: TouchEvent) => {
    if (stopped) swallow = Date.now() + 400;
    stopped = false;
    if (touch && [...e.changedTouches].some((x) => x.identifier === touch?.id)) end(false, e.timeStamp);
  };
  const onCancel = () => end(true);

  let wheel: { base: number; top: number; at: number; up: number; timer: number } | null = null;
  const wheelStops = () => {
    const w = wheel;
    wheel = null;
    if (!w) return;
    window.clearTimeout(w.timer);
    // Scrolling down opens the list, however short the wheel's step: there is no finger to carry it the rest of the way.
    if (w.up > WHEEL_OPENS_PX) sheet.letGo(0, 0);
    else sheet.letGo(w.base, 0);
  };
  const onWheel = (e: WheelEvent) => {
    still();
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const by = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? list.clientHeight : 1);
    if (!wheel) {
      const base = sheet.from();
      if (base == null || by <= 0 || touch?.on || dragsItself(e.target, list)) return;
      wheel = { base, top: list.scrollTop, at: list.scrollTop, up: 0, timer: 0 };
    }
    e.preventDefault();
    const w = wheel;
    w.up += by;
    w.up -= go(w, w.up);
    window.clearTimeout(w.timer);
    if (w.up <= 0) return wheelStops();
    w.timer = window.setTimeout(wheelStops, WHEEL_STOP_MS);
  };
  const onClick = (e: MouseEvent) => {
    if (Date.now() > swallow) return;
    swallow = 0;
    e.stopPropagation();
    e.preventDefault();
  };

  list.addEventListener('touchstart', onStart, { passive: true });
  list.addEventListener('touchend', onEnd);
  list.addEventListener('touchcancel', onCancel);
  list.addEventListener('click', onClick, true);
  const arm = (on: boolean) => {
    list.removeEventListener('touchmove', onMove);
    list.removeEventListener('wheel', onWheel);
    list.toggleAttribute('data-pull', on);
    if (!on) {
      if (wheel) {
        window.clearTimeout(wheel.timer);
        wheel = null;
      }
      if (touch) end(true);
      return;
    }
    list.addEventListener('touchmove', onMove, { passive: false });
    list.addEventListener('wheel', onWheel, { passive: false });
  };
  return {
    arm,
    off: () => {
      still();
      unfollow();
      arm(false);
      if (wheel) window.clearTimeout(wheel.timer);
      list.removeEventListener('touchstart', onStart);
      list.removeEventListener('touchend', onEnd);
      list.removeEventListener('touchcancel', onCancel);
      list.removeEventListener('click', onClick, true);
    },
  };
}
