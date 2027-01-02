'use client';

// ============================================================
// Area 1 · Homepage top bar (Pantopus Homepage Blueprint v1, Ch. 02).
//
// Wide (960 px and up): Pantopus mark & name, scale pill (drops first if width narrows),
// Home · Explore · Find help · Shop · Plans & cards (two-choice menu) · For businesses · Sign in · Try free.
// Compact (< 960 px): mark & name, Sign in, Try free, Menu dialog with For businesses first in its own group.
// Preserves keyboard focus trapping, Escape/backdrop dismiss, scroll position, and non-JS link fallbacks.
// ============================================================

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { PantopusLockup, PantopusMark } from '@/components/brand/PantopusMark';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { GLOBE_FOCUS_EVENT, type GlobeFocus } from './globeFocus';
import { selectHeroDoor, type HeroDoorKey } from './homeHeroSelect';
import styles from './homeShell.module.css';

const WIDE = 960;

/** Each scale, and the homepage sections the stage shows it behind; first match wins. */
const SCALES: Array<{ ids: string[]; label: string }> = [
  { ids: ['get-the-app'], label: 'Dawn orbit · 12,742 km' },
  { ids: ['pulse', 'moments', 'ai', 'world'], label: 'Orbital atlas · live' },
  { ids: ['plans', 'train'], label: 'Town · 5 km' },
  { ids: ['businesses'], label: 'Street · 300 m' },
  { ids: ['place', 'today', 'real', 'mail', 'cards'], label: 'One home · 15 m' },
];
const ORBIT = 'Orbit · 12,742 km';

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

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function HomeNav() {
  const [open, setOpen] = useState(false);
  const [plansMenuOpen, setPlansMenuOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [scale, setScale] = useState(ORBIT);
  const [focused, setFocused] = useState<string | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const plansWrap = useRef<HTMLDivElement>(null);
  const drawerId = useId();
  const titleId = useId();
  const plansPopId = useId();

  const cardsOpen = !isLaunchCutPath('/cards');
  const mailOpen = !isLaunchCutPath('/mail');
  const marketplaceOpen = !isLaunchCutPath('/marketplace');
  const gigsOpen = !isLaunchCutPath('/gigs');

  useEffect(() => {
    setSignedIn(/(?:^|;\s*)pantopus_session=1(?:;|$)/.test(document.cookie));
  }, []);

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

  useEffect(() => {
    if (scale !== ORBIT) setFocused(null);
  }, [scale]);
  const pill = focused ? `Focused · ${focused}` : scale;

  // ---------- Plans & cards popover ----------
  useEffect(() => {
    if (!plansMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (plansWrap.current && !plansWrap.current.contains(e.target as Node)) setPlansMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlansMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [plansMenuOpen]);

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
    const wide = window.matchMedia(`(min-width: ${WIDE}px)`);
    const onWide = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener('change', onWide);
    return () => {
      root.style.overflow = before;
      document.removeEventListener('keydown', onKey);
      wide.removeEventListener('change', onWide);
      if (opener && (document.activeElement === document.body || panel?.contains(document.activeElement))) opener.focus();
    };
  }, [open]);

  const jumpDoor = (door: HeroDoorKey) => {
    setPlansMenuOpen(false);
    close();
    selectHeroDoor({ door, scroll: true, focusInput: true });
  };

  const focusTryFree = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    close();
    const el = document.getElementById('try-pantopus');
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    window.setTimeout(() => {
      const target = el?.querySelector<HTMLElement>('input, [role="tab"][aria-selected="true"]');
      target?.focus({ preventScroll: true });
    }, still ? 0 : 220);
  };

  const drawerExplore: Array<{ label: string; href: string; hint?: string }> = [
    { label: 'Place & Home record', href: '/place' },
    { label: 'Today & Around you', href: '/today' },
    { label: 'Local pickup', href: '/pickup' },
    { label: 'Pulse & Atlas', href: '/pulse' },
    { label: 'Plans', href: '/plans' },
    ...(cardsOpen ? [{ label: 'Keepsake cards', href: '/cards' }] : []),
    ...(mailOpen ? [{ label: 'Mail', href: '/mail' }] : []),
    { label: 'Support Train', href: '/support-train' },
    ...(gigsOpen ? [{ label: 'Find work (Gigs)', href: '/gigs' }] : []),
    ...(marketplaceOpen ? [{ label: 'Personal Marketplace', href: '/marketplace' }] : []),
    { label: 'Pricing & fees', href: '/pricing' },
    { label: 'Get the app', href: '#get-the-app', hint: 'iPhone · Android' },
    { label: 'Help', href: '/help' },
  ].filter((link) => link.href.startsWith('#') || !isLaunchCutPath(link.href));

  return (
    <>
      <a className={styles.skipLink} href="#try-pantopus">
        Skip to Pantopus actions
      </a>
      <nav className={styles.nav} data-nav="" aria-label="Main">
        <div className={styles.navInner}>
          <a className={styles.brand} href="#top" aria-label="Pantopus, back to the top">
            <span className={styles.brandLockup}>
              <PantopusLockup size={21} variant="reverse" />
            </span>
            <span className={styles.brandMarkOnly}>
              <PantopusMark size={26} variant="reverse" title="Pantopus" />
            </span>
          </a>
          <span className={styles.hud} aria-hidden="true">
            <i className={styles.hudDot} />
            <span className={styles.hudText}>{pill}</span>
          </span>

          <div className={styles.navLinks}>
            <a
              href="#place"
              onClick={(e) => {
                e.preventDefault();
                jumpDoor('address');
              }}
            >
              Home
            </a>
            <a
              href="#pulse"
              onClick={(e) => {
                e.preventDefault();
                jumpDoor('explore');
              }}
            >
              Explore
            </a>
            <a
              href="#businesses"
              onClick={(e) => {
                e.preventDefault();
                jumpDoor('help');
              }}
            >
              Find help
            </a>
            <a
              href="#businesses"
              onClick={(e) => {
                e.preventDefault();
                jumpDoor('shop');
              }}
            >
              Shop
            </a>

            <div className={styles.navMenuWrap} ref={plansWrap}>
              <button
                type="button"
                className={styles.navMenuTrigger}
                aria-expanded={plansMenuOpen}
                aria-haspopup="menu"
                aria-controls={plansPopId}
                onClick={() => setPlansMenuOpen((v) => !v)}
              >
                {cardsOpen ? 'Plans & cards' : 'Plans'} <span aria-hidden="true">▾</span>
              </button>
              {plansMenuOpen ? (
                <div id={plansPopId} role="menu" className={styles.navPopover}>
                  <button type="button" role="menuitem" className={styles.navPopItem} onClick={() => jumpDoor('plan')}>
                    <strong>Make a plan</strong>
                    <span>Private, repeating or online · RSVP in browser</span>
                  </button>
                  {cardsOpen ? (
                    <button type="button" role="menuitem" className={styles.navPopItem} onClick={() => jumpDoor('card')}>
                      <strong>Send a card</strong>
                      <span>Keepsake cards sealed by hand · free by link</span>
                    </button>
                  ) : null}
                  <div className={styles.navPopDivider} aria-hidden="true" />
                  <Link href="/support-train" role="menuitem" className={styles.navPopItem} onClick={() => setPlansMenuOpen(false)}>
                    <strong>Support Train</strong>
                    <span>Organize meals &amp; help when life gets busy</span>
                  </Link>
                  {mailOpen ? (
                    <Link href="/mail" role="menuitem" className={styles.navPopItem} onClick={() => setPlansMenuOpen(false)}>
                      <strong>Mail</strong>
                      <span>Household mail, receipts &amp; offers you choose</span>
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>

            <Link href="/businesses#for-businesses" className={styles.navBizLink}>
              For businesses
            </Link>
          </div>

          <div className={styles.navActions}>
            <Link className={styles.navBizMobile} href="/businesses#for-businesses">
              For businesses
            </Link>
            {signedIn ? (
              <Link className={styles.navCta} href="/app/today">
                Open Pantopus
              </Link>
            ) : (
              <>
                <Link className={styles.signIn} href="/login">
                  Sign in
                </Link>
                <a className={`${styles.navCta} ${styles.navTryFree}`} href="#try-pantopus" onClick={focusTryFree}>
                  Try free
                </a>
              </>
            )}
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

        <nav className={styles.drawerList} aria-label="For business owners">
          <span className={styles.drawerGroup}>Business owners</span>
          <Link href="/businesses#for-businesses" className={styles.drawerBiz} onClick={close}>
            For businesses
            <span>Share an offer · claim</span>
          </Link>
          <Link href="/list-your-business" onClick={close}>
            List a new business
            <span>Free</span>
          </Link>
        </nav>

        <nav className={styles.drawerList} aria-label="Six ways to start">
          <span className={styles.drawerGroup}>Start on Pantopus</span>
          <button type="button" className={styles.drawerBtn} onClick={() => jumpDoor('address')}>
            Check a home
          </button>
          <button type="button" className={styles.drawerBtn} onClick={() => jumpDoor('explore')}>
            Explore nearby
          </button>
          <button type="button" className={styles.drawerBtn} onClick={() => jumpDoor('help')}>
            Find help
          </button>
          <button type="button" className={styles.drawerBtn} onClick={() => jumpDoor('shop')}>
            {marketplaceOpen ? 'Buy & sell' : 'Shop nearby'}
          </button>
          <button type="button" className={styles.drawerBtn} onClick={() => jumpDoor('plan')}>
            Make plans
          </button>
          {cardsOpen ? (
            <button type="button" className={styles.drawerBtn} onClick={() => jumpDoor('card')}>
              Send a card
            </button>
          ) : null}
        </nav>

        <nav className={styles.drawerList} aria-label="Everything on Pantopus">
          <span className={styles.drawerGroup}>Explore</span>
          {drawerExplore.map((link) =>
            link.href.startsWith('#') ? (
              <a key={link.href} href={link.href} onClick={close}>
                {link.label}
                {link.hint && <span aria-hidden="true">{link.hint}</span>}
              </a>
            ) : (
              <Link key={link.href} href={link.href} onClick={close}>
                {link.label}
              </Link>
            ),
          )}
        </nav>

        <div className={styles.drawerActions}>
          {signedIn ? (
            <Link className={styles.lightBtn} href="/app/today" onClick={close}>
              Open Pantopus
            </Link>
          ) : (
            <>
              <a className={styles.lightBtn} href="#try-pantopus" onClick={focusTryFree}>
                Try Pantopus free
              </a>
              <Link className={styles.ghostBtn} href="/login" onClick={close}>
                Sign in
              </Link>
            </>
          )}
        </div>
      </div>
    </>
  );
}
