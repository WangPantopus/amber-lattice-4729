'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getAuthToken } from '@pantopus/api';
import MailboxHeader, { mailboxHref, mailboxView } from '@/components/mailbox/MailboxHeader';
import GuidanceScreen from '@/components/guidance/GuidanceScreen';
import { deliveryState } from '@/components/mailbox/MailboxHero';
import MailboxToday, { useMailWide } from '@/components/mailbox/MailboxToday';
import MailboxErrorBoundary from '@/components/mailbox/MailboxErrorBoundary';
import { MailboxToastProvider } from '@/components/mailbox/MailboxToast';
import { MailboxProvider, useMailboxContext } from '@/contexts/MailboxContext';
import { useMailboxDrawers, useVacationHold } from '@/lib/mailbox-queries';
import { useMe } from '@/lib/me';
import { launchFeatures } from '@/lib/featureFlags';
import { MailboxIcons } from '@/lib/icons';
import ComposeLetter from './_components/ComposeLetter';
import type { LetterChatDraft } from '@pantopus/types';
import { takeLetterDraft } from '@/lib/aiDraftHandoff';

// The delivery moment plays the first time you open Mail after a round,
// remembered per account in this browser (contract `delivery.last_at`).
const ROUND_SEEN_KEY = 'pantopus_mail_round_seen:';
const MOMENT_MS = 1800;

/**
 * Route-level layout for all /mailbox/* pages.
 *
 * Provides:
 * - Auth redirect (client-side)
 * - MailboxContext + MailboxToastProvider
 * - The Mailbox's navigation in the page (MailboxHeader): the title, search
 *   and "…" menu, drawer chips and tabs on the main screens, a back bar on
 *   the others
 * - Your mailbox and today's delivery (MailboxHero) on Incoming, with the
 *   delivery moment once per round; on a wide window (1280 px and up) the
 *   pane beside the list shows it instead, while no mail is open
 * - Travel dates banner
 * - Error boundaries around each major section
 * - Children fill the remaining space (nested layouts handle list/detail split)
 *
 * Phones scroll the page like every other tab (and keep the tab's place);
 * from md up the Mailbox fills the window and its list and letter scroll
 * side by side. On a wide window the main screens and Sent are a page of
 * limited width in the middle, not a strip at the left edge.
 */
export default function MailboxRouteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();

  // ── Auth check ──────────────────────────────────────────
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      router.replace('/login');
      return;
    }
    setAuthChecked(true);
  }, [router]);

  // Not authenticated yet — render nothing before providers
  if (!authChecked) return null;

  return (
    <MailboxProvider>
      <MailboxToastProvider>
        <Suspense>
          <MailboxLayoutInner>{children}</MailboxLayoutInner>
        </Suspense>
      </MailboxToastProvider>
    </MailboxProvider>
  );
}

// ── Inner layout (has access to context + toast) ─────────────

function MailboxLayoutInner({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const searchParams = useSearchParams();
  const view = mailboxView(pathname, searchParams.get('drawer'));

  // The main screen last shown: where the other pages' back bar returns.
  const [backHref, setBackHref] = useState('/app/mailbox/personal');
  const mainHref = view.kind === 'main' && !view.pushed ? mailboxHref(view.tab, view.drawer)
    : view.kind === 'sent' && !view.pushed ? '/app/mailbox/sent'
      : null;
  useEffect(() => {
    if (mainHref) setBackHref(mainHref);
  }, [mainHref]);

  // Launch cut #8 (Mail extras): writing a letter is hidden.
  const [composeOpen, setComposeOpen] = useState(false);
  // A letter Pantopus AI wrote, on its way from the assistant's chat ("Open in Mail"): the composer opens with it,
  // once, as Mail opens. Nothing is sent until the person sends it there.
  const [letterDraft, setLetterDraft] = useState<LetterChatDraft | null>(null);
  useEffect(() => {
    if (!launchFeatures.mailExtras) return;
    const draft = takeLetterDraft();
    if (!draft) return;
    setLetterDraft(draft);
    setComposeOpen(true);
  }, []);
  // `?write=1` (a search for "write a letter"): the letter opens with the page, once.
  useEffect(() => {
    if (!launchFeatures.mailExtras || new URLSearchParams(window.location.search).get('write') !== '1') return;
    setComposeOpen(true);
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  // ── Your mailbox and today's delivery ──────────────────
  const { data: drawers } = useMailboxDrawers();
  const { data: me } = useMe();
  const { deliveryOpening, setDeliveryOpening } = useMailboxContext();
  const delivery = drawers?.delivery;
  const today = deliveryState(delivery);
  const roundAt = today?.kind === 'came' ? today.at : null;
  const onIncoming = view.kind === 'main' && view.tab === 'incoming' && !view.pushed;
  // The first time Incoming shows after a round, the door opens and today's
  // pieces slide out (under 2 seconds); Reduce Motion skips it.
  useEffect(() => {
    if (!onIncoming || !roundAt || !me?.id) return;
    const key = `${ROUND_SEEN_KEY}${me.id}`;
    let seen: string | null = null;
    try { seen = window.localStorage.getItem(key); } catch { /* storage off: it plays each visit */ }
    if (seen && new Date(seen).getTime() >= new Date(roundAt).getTime()) return;
    try { window.localStorage.setItem(key, roundAt); } catch { /* storage off */ }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    setDeliveryOpening(true);
    const done = window.setTimeout(() => setDeliveryOpening(false), MOMENT_MS);
    return () => { window.clearTimeout(done); setDeliveryOpening(false); };
  }, [onIncoming, roundAt, me?.id, setDeliveryOpening]);

  // ── Travel dates banner ───────────────────────────────
  const { data: vacationHold } = useVacationHold();
  const isTravelActive =
    vacationHold &&
    (vacationHold.status === 'active' || vacationHold.status === 'scheduled');
  const holdDay = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const held = vacationHold?.held_count ?? vacationHold?.items_held_count ?? 0;
  const holdLine = !isTravelActive ? '' : vacationHold.status === 'scheduled'
    ? `Your mail hold starts ${holdDay(vacationHold.start_date)}`
    : `Your mail is on hold until ${holdDay(vacationHold.end_date)}${held > 0 ? ` · ${held} held` : ''}`;

  // The banners belong to the main screens and Sent; a letter, folder or card
  // opened from one is its own screen on phones.
  const bannerClass = view.kind === 'main' || view.kind === 'sent' ? (view.pushed ? 'hidden md:flex' : 'flex') : 'hidden';

  // A wide window: the main screens and Sent sit in the middle, and the pane beside the list shows your mailbox and
  // today's delivery (the drawer's layout), so it leaves the top.
  const wide = useMailWide();
  const centered = view.kind === 'main' || view.kind === 'sent';

  return (
    <div className={`bg-app md:flex md:h-[calc(100vh-3.5rem)] md:flex-col md:overflow-hidden${centered ? ' xl:mx-auto xl:w-full xl:max-w-[1200px] xl:border-x xl:border-app-border' : ''}`}>
      <MailboxHeader
        view={view}
        backHref={backHref}
        hero={wide ? null : <MailboxToday personal={view.kind === 'main' && view.drawer === 'personal'} />}
        onWriteLetter={launchFeatures.mailExtras ? () => setComposeOpen(true) : undefined}
      />

      {/* Your mail on hold: until when, and what it has kept so far */}
      {isTravelActive && (
        <button
          type="button"
          onClick={() => router.push('/app/mailbox/travel')}
          className={`${bannerClass} w-full items-center gap-2 px-4 py-2 bg-amber-50 border-b border-amber-200 text-left flex-shrink-0 dark:bg-amber-950/30 dark:border-amber-800`}
          aria-label={`${holdLine}. Open Hold my mail.`}
        >
          <MailboxIcons.travel className="w-4 h-4 flex-shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <span className="text-xs font-medium text-amber-800 truncate dark:text-amber-200">{holdLine}</span>
        </button>
      )}

      {/* Nested layouts / pages fill remaining space */}
      <div className="md:flex-1 md:min-h-0 md:overflow-hidden">
        <MailboxErrorBoundary section="mailbox">
          {children}
        </MailboxErrorBoundary>
      </div>

      {composeOpen && <ComposeLetter letter={letterDraft} onClose={() => { setComposeOpen(false); setLetterDraft(null); }} />}
      {/* Mail's first screen has loaded (and today's delivery has finished opening): its guidance card may show. */}
      {view.kind === 'main' && !view.pushed && drawers && !deliveryOpening ? <GuidanceScreen name="mail" facts={{ sentAny: Boolean(drawers.sent?.any) }} /> : null}
    </div>
  );
}
