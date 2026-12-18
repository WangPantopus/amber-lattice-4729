'use client';

// ============================================================
// The homepage's top bar (docs/product/homepage-redesign/DESIGN.md, section 3.1).
//
// Wide (960 px and up): the mark, the scale pill, the six engines (Address · Plans · Cards · Businesses · Today ·
// Pulse), Sign in and Try free. Narrower: the mark, Try free and a menu button that opens a slide-over with every
// engine, Support Train, Pricing, Get the app, Help and Sign in. The slide-over is a modal dialog: the focus stays in
// it, Escape or the backdrop closes it, the page under it doesn't scroll, and the focus goes back to the menu button.
//
// The scale pill replaces the old rail on the right edge, which collided with the words: it says what scale the
// stage behind the page is at for the section in the middle of the screen (Orbit, One home, Street, Town, Orbital
// atlas, Dawn), and where the Earth turned when the hero focused it on a place (globeFocus.ts). It lives in the bar,
// so it can never cover a card or a footer link.
// ============================================================

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { PantopusMark } from '@/components/brand/PantopusMark';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { HOME_MENU } from './pillarLinks';
import { GLOBE_FOCUS_EVENT, type GlobeFocus } from './globeFocus';
import styles from './homeShell.module.css';

/** The bar's breakpoint (DESIGN.md, section 4); homeShell.module.css uses the same number. */
const WIDE = 960;

/** Each scale, and the homepage sections (CONTRACT.md, section 4) the stage shows it behind; first match wins. */
const SCALES: Array<{ ids: string[]; label: string }> = [
  { ids: ['get-the-app'], label: 'Dawn orbit · 12,742 km' },
  { ids: ['pulse', 'moments', 'ai', 'world'], label: 'Orbital atlas · live' },
  { ids: ['plans', 'train'], label: 'Town · 5 km' },
  { ids: ['businesses'], label: 'Street · 300 m' },
  { ids: ['place', 'today', 'real', 'mail', 'cards'], label: 'One home · 15 m' },
];
const ORBIT = 'Orbit · 12,742 km';

/** The scale for the section under the middle of the screen. */
function scaleAtMiddle(): string {
  const mid = window.innerHeight / 2;
  for (const scale of SCALES) {
    for (const id of scale.ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top <= mid && r.bottom > mid) return scale.label;
    }
  }
  return ORBIT;
}

/** The slide-over's rows: the engines first, then the rest of the site. Pages switched off for launch are left out. */
const DRAWER_LINKS: Array<{ label: string; href: string; hint: string }> = [
  { label: 'Address & home', href: '/start', hint: '/start' },
  { label: 'Plans', href: '/plans', hint: '/plans' },
  { label: 'Keepsake cards & Mail', href: '/cards', hint: '/cards' },
  { label: 'Businesses', href: '/businesses', hint: '/businesses' },
  { label: 'Today & Around you', href: '/today', hint: '/today' },
  { label: 'Pulse & Atlas', href: '/pulse', hint: '/pulse' },
  { label: 'Support Train', href: '/support-train', hint: '/support-train' },
  { label: 'Pricing', href: '/pricing', hint: '/pricing' },
  { label: 'Get the app', href: '#get-the-app', hint: 'iPhone · Android' },
  { label: 'Help', href: '/help', hint: '/help' },
].filter((link) => link.href.startsWith('#') || !isLaunchCutPath(link.href));

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function HomeNav() {
  const [open, setOpen] = useState(false);
  const [scale, setScale] = useState(ORBIT);
  const [focused, setFocused] = useState<string | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const drawerId = useId();
  const titleId = useId();

  // ---------- the scale pill ----------
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      setScale(scaleAtMiddle());
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    const onFocus = (e: Event) => setFocused((e as CustomEvent<GlobeFocus | null>).detail?.label ?? null);
    window.addEventListener(GLOBE_FOCUS_EVENT, onFocus);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener(GLOBE_FOCUS_EVENT, onFocus);
    };
  }, []);
  // The Earth's focus holds while the hero is on screen; scrolling to another scale clears it.
  useEffect(() => {
    if (scale !== ORBIT) setFocused(null);
  }, [scale]);
  const pill = focused ? `Focused · ${focused}` : scale;

  // ---------- the slide-over ----------
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    const opener = menuButton.current;
    const panel = drawer.current;
    panel?.querySelector<HTMLElement>(FOCUSABLE)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    // Widening the window past the breakpoint puts the links back in the bar.
    const wide = window.matchMedia(`(min-width: ${WIDE}px)`);
    const onWide = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener('change', onWide);
    return () => {
      root.style.overflow = before;
      document.removeEventListener('keydown', onKey);
      wide.removeEventListener('change', onWide);
      // Back to the button that opened it, unless a link took the focus somewhere else on purpose.
      if (opener && (document.activeElement === document.body || panel?.contains(document.activeElement))) opener.focus();
    };
  }, [open]);

  return (
    <>
      <nav className={styles.nav} data-nav="" aria-label="Main">
        <div className={styles.navInner}>
          <a className={styles.brand} href="#top" aria-label="Pantopus, back to the top">
            <PantopusMark size={26} variant="reverse" />
            Pantopus
          </a>
          <span className={styles.hud} aria-hidden="true">
            <i className={styles.hudDot} />
            <span className={styles.hudText}>{pill}</span>
          </span>
          <div className={styles.navLinks}>
            {HOME_MENU.map(({ href, label, page }) =>
              page ? (
                <Link key={href} href={href}>
                  {label}
                </Link>
              ) : (
                <a key={href} href={href}>
                  {label}
                </a>
              ),
            )}
          </div>
          <div className={styles.navActions}>
            <Link className={styles.signIn} href="/login">
              Sign in
            </Link>
            <a className={styles.navCta} href="#try-pantopus">
              Try free
            </a>
            <button
              ref={menuButton}
              type="button"
              className={styles.burger}
              aria-label="Open menu"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={drawerId}
              onClick={() => setOpen(true)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
          </div>
        </div>
      </nav>

      <div className={styles.drawerBackdrop} data-open={open || undefined} onClick={close} aria-hidden="true" />
      <div
        ref={drawer}
        id={drawerId}
        className={styles.drawer}
        data-open={open || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // Closed, it is off screen and out of the tab order and the accessibility tree.
        inert={!open}
      >
        <div className={styles.drawerHead}>
          <span id={titleId} className={styles.brand}>
            <PantopusMark size={22} variant="reverse" />
            Menu
          </span>
          <button type="button" className={styles.drawerClose} onClick={close} aria-label="Close menu">
            ✕
          </button>
        </div>
        <nav className={styles.drawerList} aria-label="Everything on Pantopus">
          {DRAWER_LINKS.map((link) =>
            link.href.startsWith('#') ? (
              <a key={link.href} href={link.href} onClick={close}>
                {link.label}
                <span aria-hidden="true">{link.hint}</span>
              </a>
            ) : (
              <Link key={link.href} href={link.href} onClick={close}>
                {link.label}
                <span aria-hidden="true">{link.hint}</span>
              </Link>
            ),
          )}
        </nav>
        <div className={styles.drawerActions}>
          <a className={styles.lightBtn} href="#try-pantopus" onClick={close}>
            Try Pantopus free
          </a>
          <Link className={styles.ghostBtn} href="/login" onClick={close}>
            Sign in
          </Link>
        </div>
      </div>
    </>
  );
}
