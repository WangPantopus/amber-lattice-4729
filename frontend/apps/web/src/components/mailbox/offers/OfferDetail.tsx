'use client';

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Bookmark, BookmarkCheck, CalendarCheck, Check, ChevronDown, ChevronRight, Clock, MapPin, QrCode, Share2, ShoppingBag } from 'lucide-react';
import { mailCampaigns, mailCoupons } from '@pantopus/api';
import MapsButton from '@/components/map/MapsMenu';
import QRCode from '@/components/ui/QRCode';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents } from '@/components/money/money';
import { businessPagePath } from '@/components/business/public/publicEvents';
import type { MapsPlace } from '@/lib/mapsApps';
import { mailboxKeys } from '@/lib/mailbox-queries';
import { useMe } from '@/lib/me';
import useMailAddressee from '@/components/mailbox/useMailAddressee';
import CouponTicket, { BusinessMark, RatingText } from './CouponTicket';
import { milesText } from './LocalOffersShelf';
import OfferSettingsSheet from './OfferSettingsSheet';
import { savingsKey } from './SavingsPage';
import useOfferRead from './useOfferRead';
import styles from './offers.module.css';

type Offer = mailCoupons.LocalOffer;

const POLL_MS = 3000;

/** "25% off" for "25% OFF"; a two-for-one keeps its capitals. */
function offWords(label: string | null): string {
  if (!label) return 'your coupon';
  return label === 'BOGO' ? 'BOGO' : label.toLowerCase();
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function dayText(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** Where the business is, on one line; a home-based business that keeps its address private gives its town only. */
function placeLine(place: NonNullable<Offer['place']>): string {
  const town = [place.city, [place.state, place.address ? place.zipcode : null].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [place.address, town].filter(Boolean).join(', ');
}

/**
 * Directions to the business. By its street address (or its exact point) when the page shows one; a home-based
 * business with a private address is looked up by name and town, never by its approximate point.
 */
function mapsPlaceOf(place: NonNullable<Offer['place']>, businessName: string): MapsPlace | null {
  if (!place.approximate) {
    if (place.address) return { words: placeLine(place) };
    if (place.latitude != null && place.longitude != null) return { latitude: place.latitude, longitude: place.longitude, name: businessName };
  }
  const town = [place.city, place.state].filter(Boolean).join(', ');
  return town ? { words: `${businessName}, ${town}`, pinOnly: true } : null;
}

function termsLine(offer: Offer): string {
  const c = offer.creative;
  return [c.min_purchase_cents > 0 ? `${formatCents(c.min_purchase_cents)} minimum` : 'No minimum', `Through ${dayText(offer.expires_at)}`, '1 per home'].join(' · ');
}

/** The Tier E3 ring: fills over the read, then says what the home earned. Never drawn outside Tier E3. */
function ReadRing({ fraction, earn }: { fraction: number; earn: { status: string; amount_cents: number } | null }) {
  const r = 9;
  const c = 2 * Math.PI * r;
  const paid = earn && earn.status === 'verified';
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-app-border bg-app-surface px-2.5 py-1 text-xs font-semibold text-app-text" data-testid="offer-read-ring" role="status">
      {paid ? (
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-3 w-3" aria-hidden="true" /></span>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r={r} fill="none" stroke="rgb(var(--app-border))" strokeWidth="3" />
          <circle cx="12" cy="12" r={r} fill="none" stroke="#059669" strokeWidth="3" strokeLinecap="round"
            strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, fraction)))} transform="rotate(-90 12 12)" style={{ transition: 'stroke-dashoffset 250ms linear' }} />
        </svg>
      )}
      <span className={paid ? 'text-emerald-700 dark:text-emerald-300' : ''}>
        {paid ? `+${earn.amount_cents}¢ earned` : earn ? 'Read · in review' : 'Reading…'}
      </span>
    </span>
  );
}

/** What "Order" opens: the storefront, a service booked and paid online, or the business's counter checkout. */
function whereSpent(offer: Offer) {
  const target = offer.creative.order_target;
  const booking = target && target.kind !== 'business_page' ? target.booking ?? null : null;
  // Wave D: the business's storefront, whole or at one item, with the coupon already in the bag.
  const storefront = target?.storefront && target.available !== false ? target.storefront : null;
  const counterUsername = target?.username || offer.business.username;
  return { booking, storefront, counterUsername, closed: target?.available === false || (!booking && !storefront && !counterUsername) };
}

/**
 * The offer on screen, as the newest answer about it says. Answers can come back in another order than they were asked in: one that
 * was asked before what is shown, or before a change of ours went through, says how it was, and is left out.
 */
function useNewestOffer(deliveryId: string, onDenied: () => void) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const asked = useRef(0);
  const shown = useRef(0);
  /** Call it when asking; what it returns takes the answer, and gives it back when it is shown (null: something newer is). */
  const asking = useCallback(() => {
    const turn = ++asked.current;
    return (fresh: Offer): Offer | null => {
      if (turn < shown.current) return null;
      shown.current = turn;
      setOffer(fresh);
      return fresh;
    };
  }, []);
  /** A change of ours went through: whatever was asked before now is from before it. */
  const changed = useCallback((change?: (was: Offer) => Offer) => {
    shown.current = ++asked.current;
    if (change) setOffer((was) => (was ? change(was) : was));
  }, []);
  const readAgain = useCallback(() => {
    const take = asking();
    return mailCoupons.getOffer(deliveryId).then((answer) => take(answer.offer), (error) => {
      // Signed out, not theirs, or not there any more: no code of it stays on screen.
      const status = apiError(error).status ?? 0;
      if ([401, 403, 404].includes(status)) {
        // An answer that was asked for before this no doesn't bring it back.
        shown.current = ++asked.current;
        onDenied();
      }
      if (status === 403 || status === 404) setOffer(null);
      throw error;
    });
  }, [asking, deliveryId, onDenied]);
  const opened = useCallback((fresh: Offer) => { asking()(fresh); }, [asking]);
  return { offer, asking, changed, readAgain, opened };
}

/** One offer, for one person: another offer, or another account signed in meanwhile, starts a page of its own. */
export default function OfferDetail(props: { deliveryId: string; drawer: string }) {
  const viewer = useMe().data?.id ?? null;
  const [seen, setSeen] = useState({ viewer, turn: 0 });
  // Who it is becomes known a moment after the page opens: that isn't another person.
  if (viewer && viewer !== seen.viewer) setSeen({ viewer, turn: seen.viewer ? seen.turn + 1 : seen.turn });
  return <OpenedOffer key={`${props.deliveryId}:${seen.turn}`} {...props} />;
}

/**
 * An opened Local Offer (Wave E, design A17.5): the perforated coupon, its timed read, "Order with N% off" into the
 * business's Pantopus checkout with the coupon attached, the rotating in-store QR with its typed code, Save to
 * Vault, and the household's controls. Outside Tier E3 nothing on this screen mentions earning.
 */
function OpenedOffer({ deliveryId, drawer }: { deliveryId: string; drawer: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [qr, setQr] = useState<mailCoupons.OfferQr | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  // Which opening of the panel an answer is for: one that lands after it closed, or the page was put away, is left out.
  const qrTurn = useRef(0);
  const { offer, asking, changed, readAgain, opened: showOpened } = useNewestOffer(deliveryId, useCallback(() => { qrTurn.current += 1; setQrOpen(false); setQr(null); }, []));
  const read = useOfferRead(deliveryId, showOpened);
  const { homes } = useMailAddressee();

  const [busy, setBusy] = useState<'order' | 'qr' | 'save' | 'share' | 'say' | 'stop' | 'release' | null>(null);
  const [qrProblem, setQrProblem] = useState('');
  const [finePrintOpen, setFinePrintOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Opened from its saved copy in the Vault: the way back to that copy if the offer is gone.
  const savedCopyId = useSearchParams().get('saved');

  const refreshLists = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: [...mailboxKeys.all, 'drawer', 'home'] });
  }, [queryClient]);

  // The shelf row stops being "new" once the offer has opened.
  const opened = Boolean(offer);
  useEffect(() => { if (opened) refreshLists(); }, [opened, refreshLists]);

  // Tier E3: a read that earned shows in the Earn wallet at once.
  const earned = Boolean(read.result?.earn);
  useEffect(() => { if (earned) void queryClient.invalidateQueries({ queryKey: ['mailbox', 'earn-summary'] }); }, [earned, queryClient]);

  // Which Home this offer came to, for its settings.
  const homeId = offer?.home_id ?? null;

  const redemption = offer?.redemption ?? null;
  const redeemed = offer?.status === 'redeemed' || redemption?.status === 'redeemed';
  const expired = !redeemed && (read.problem === 'expired' || offer?.status === 'expired' || redemption?.status === 'expired');
  const held = redemption?.status === 'reserved';

  // While the QR is on screen (or a checkout holds the coupon), ask the server whether it has been used: the
  // screen flips to "Redeemed" by itself when the cashier scans it.
  const watching = Boolean(offer) && !redeemed && !expired && (qrOpen || held);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      readAgain().catch(() => { /* next round */ });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [watching, readAgain]);

  useEffect(() => {
    if (!redeemed) return;
    setQrOpen(false);
    refreshLists();
    void queryClient.invalidateQueries({ queryKey: savingsKey });
    void queryClient.invalidateQueries({ queryKey: mailboxKeys.vaultFolders() });
  }, [redeemed, refreshLists, queryClient]);

  // A checkout took the coupon while its code was on screen, or it was used, or ran out: that code is no use at the counter, so it
  // goes at once, the typed one too.
  useEffect(() => {
    if (!held && !redeemed && !expired) return;
    setQrOpen(false);
    setQr(null);
  }, [held, redeemed, expired]);

  // The QR is good for five minutes: ask for the next one while it stays on screen.
  const qrTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Whether a code is still wanted: an answer that lands after the panel closed starts no renewal.
  const qrWanted = useRef(false);
  const renewQrIn = useCallback((ms: number, renew: () => void) => {
    if (qrTimer.current) clearTimeout(qrTimer.current);
    qrTimer.current = qrWanted.current ? setTimeout(renew, ms) : null;
  }, []);
  const loadQr = useCallback(async () => {
    const turn = qrTurn.current;
    try {
      const next = await mailCoupons.getOfferQr(deliveryId);
      if (!qrWanted.current || turn !== qrTurn.current) return false;
      setQr(next);
      setQrProblem('');
      renewQrIn(Math.max(30, next.refresh_after_seconds) * 1000, () => { void loadQr(); });
      return true;
    } catch (error) {
      if (turn !== qrTurn.current) return false;
      const problem = apiError(error);
      setQrProblem(problem.message);
      // The server said no to this coupon: the code from before goes at once. Otherwise it is only that no answer came.
      if (problem.status && problem.status >= 400 && problem.status < 500 && ![408, 429].includes(problem.status)) { qrTurn.current += 1; setQr(null); }
      // No new code, and it may still come: asked again shortly, while the one on screen says it has run out once it has.
      if (!['ALREADY_REDEEMED', 'OFFER_EXPIRED', 'OFFER_NOT_FOUND', 'COUPON_ONLINE_ONLY'].includes(problem.code || '')) renewQrIn(15_000, () => { void loadQr(); });
      if (problem.code === 'ALREADY_REDEEMED' || problem.code === 'COUPON_IN_USE') {
        readAgain().catch(() => {});
      }
      return false;
    }
  }, [deliveryId, readAgain, renewQrIn]);
  // The code on screen runs out a minute after it is due to be renewed: past that, it is never shown as live. Counted
  // from when it came, as this device's clock may be wrong, and looked at again when the page comes back.
  const [qrOver, setQrOver] = useState(false);
  useEffect(() => {
    if (!qr) return;
    const cameAt = Date.now();
    const goodFor = (qr.refresh_after_seconds + 50) * 1000;
    const look = () => {
      // Put away, nobody shows it to anyone: it goes, and a new one is asked for when the page comes back (below).
      if (document.visibilityState === 'hidden') { qrTurn.current += 1; setQr(null); return; }
      const over = Date.now() - cameAt >= goodFor;
      setQrOver(over);
      if (over && qrWanted.current && document.visibilityState === 'visible') void loadQr();
    };
    setQrOver(false);
    const timer = setTimeout(() => setQrOver(true), goodFor);
    document.addEventListener('visibilitychange', look);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, [qr, loadQr]);
  // Closing the panel stops the renewals; leaving the screen does too. (Opening it must not: the first code's
  // timer is armed just before the panel shows.)
  useEffect(() => {
    if (qrOpen && !redeemed && !expired && !held) return;
    qrWanted.current = false;
    qrTurn.current += 1;
    if (qrTimer.current) { clearTimeout(qrTimer.current); qrTimer.current = null; }
  }, [qrOpen, redeemed, expired, held]);
  useEffect(() => () => { qrWanted.current = false; if (qrTimer.current) clearTimeout(qrTimer.current); }, []);
  // Back with the panel still open: a new code, and the offer as it is by now.
  useEffect(() => {
    if (!qrOpen) return;
    const back = () => {
      if (document.visibilityState !== 'visible' || !qrWanted.current) return;
      setQrProblem('');
      void loadQr();
      readAgain().catch(() => {});
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [qrOpen, loadQr, readAgain]);
  // The offer on screen, for an answer that comes after they left it.
  const here = useRef<string | null>(null);
  useEffect(() => {
    here.current = deliveryId;
    return () => { here.current = null; };
  }, [deliveryId]);
  // The code opens under the ticket, below the fold when the offer has a photo: bring all of it into view.
  const qrPanel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (qrOpen) qrPanel.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [qrOpen]);

  // Opened from its saved copy and the offer can't be read any more (it ended, or offers are off): the copy opens.
  const gone = !read.loading && !offer && read.problem !== 'failed';
  useEffect(() => {
    if (gone && savedCopyId) router.replace(`/app/mailbox/home/${encodeURIComponent(savedCopyId)}?offer=gone`);
  }, [gone, savedCopyId, router]);

  if (read.loading || (gone && savedCopyId)) {
    return (
      <Frame drawer={drawer}>
        <div className="space-y-3" role="status" aria-label="Opening the offer">
          <div className="h-[230px] animate-pulse rounded-[18px] bg-app-surface-sunken" />
          <div className="h-12 animate-pulse rounded-xl bg-app-surface-sunken" />
        </div>
      </Frame>
    );
  }

  if (!offer) {
    return (
      <Frame drawer={drawer}>
        <div className="flex flex-col items-center px-6 py-16 text-center">
          <h2 className="text-lg font-semibold text-app-text">{read.problem === 'failed' ? "Couldn't open this offer" : 'This offer is no longer here'}</h2>
          <p className="mt-1 max-w-xs text-sm text-app-text-secondary">
            {read.problem === 'failed' ? read.problemText : 'It may have ended, or your household stopped offers from this business.'}
          </p>
          <Link href={`/app/mailbox/${drawer}`} className="mt-5 inline-flex min-h-[44px] items-center rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700">
            Back to Mail
          </Link>
        </div>
      </Frame>
    );
  }

  const c = offer.creative;
  const isCoupon = c.format === 'coupon' && Boolean(c.discount_label);
  const canOrder = isCoupon && (c.redemption_mode === 'order' || c.redemption_mode === 'both');
  const canQr = isCoupon && (c.redemption_mode === 'qr' || c.redemption_mode === 'both');
  const live = !redeemed && !expired;
  const saved = Boolean(offer.vault_mail_id);
  const businessName = offer.business.name;
  const verification = offer.business.verification;
  const rating = offer.business.rating != null ? { value: offer.business.rating, count: offer.business.review_count } : null;
  const place = offer.place;
  const directions = place ? mapsPlaceOf(place, businessName) : null;
  const distance = milesText(offer.distance_miles);
  const { booking, storefront, closed } = whereSpent(offer);
  const orderClosed = canOrder && closed;

  // What was tapped, for the business's totals: never waited for, and never an error here.
  const tapped = (what: mailCoupons.OfferTap) => { mailCoupons.offerTapped(deliveryId, what).catch(() => {}); };

  const clip = async (saveToVault: boolean) => {
    const take = asking();
    const answer = await mailCoupons.clipOffer(deliveryId, saveToVault ? { save_to_vault: true } : {});
    const taken = take(answer.offer);
    if (taken) changed();
    refreshLists();
    return { ...answer, taken };
  };

  const order = async () => {
    setBusy('order');
    tapped('order');
    try {
      // As it is this moment: someone at home may just have started a checkout with it, or used it. This page then says so.
      const now = (redemption ? await readAgain() : (await clip(false)).taken) ?? await readAgain();
      const mine = now?.redemption;
      // They went elsewhere, or to another offer, while it was looked at: nothing opens over that.
      if (!now || !mine || mine.status !== 'clipped' || now.status === 'redeemed' || now.status === 'expired' || here.current !== deliveryId) return;
      // Where it is spent, as the business has it now.
      const to = whereSpent(now);
      const query = `coupon=${encodeURIComponent(mine.id)}&offer=${encodeURIComponent(deliveryId)}`;
      // The storefront, or the service, the business chose (paid with the coupon taken off); otherwise its counter checkout.
      if (to.closed) toast.error("This business isn't taking orders on Pantopus right now.");
      else if (to.storefront) {
        router.push(businessPagePath(to.storefront.username, 'mail_coupon', { order: '1', offer_delivery_id: deliveryId, ...(to.storefront.item_id ? { item: to.storefront.item_id } : {}) }));
      } else if (to.booking) router.push(`/book/${encodeURIComponent(to.booking.page_slug)}/${encodeURIComponent(to.booking.event_type_slug)}?${query}`);
      else if (to.counterUsername) router.push(`/pay/b/${encodeURIComponent(to.counterUsername)}?${query}`);
      else toast.error("This business isn't taking orders on Pantopus right now.");
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setBusy(null);
    }
  };

  const showQr = async () => {
    if (qrOpen) { qrWanted.current = false; setQrOpen(false); setQr(null); return; }
    setBusy('qr');
    qrWanted.current = true;
    const ok = await loadQr();
    setBusy(null);
    if (!qrWanted.current) return;
    setQrOpen(true);
    if (ok) {
      // Asking for the QR clips the coupon for the home.
      readAgain().catch(() => {});
      refreshLists();
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      const answer = await clip(true);
      void queryClient.invalidateQueries({ queryKey: mailboxKeys.vaultFolders() });
      void queryClient.invalidateQueries({ queryKey: [...mailboxKeys.all, 'drawer', 'home'] });
      toast.success('Saved to your Vault, in Local Offers.', undefined, answer.vault_mail_id
        ? { label: 'Open', onClick: () => router.push(`/app/mailbox/home/${answer.vault_mail_id}`) } : undefined);
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setBusy(null);
    }
  };

  // `version`: the hold that was on screen at the tap. A newer checkout is never cancelled for it.
  const release = async (version: string) => {
    setBusy('release');
    try {
      await mailCoupons.releaseOffer(deliveryId, version);
      // What it is by now, not as that answer had it: somebody at home may have started another checkout since.
      changed();
      await readAgain();
    } catch (error) {
      toast.error(apiError(error).message);
      readAgain().catch(() => { /* The next round reads it. */ });
    } finally {
      setBusy(null);
    }
  };

  // Tells the others at home, once for each offer; the answer says who heard.
  const share = async () => {
    setBusy('share');
    try {
      toast.success((await mailCoupons.shareOffer(deliveryId)).text);
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setBusy(null);
    }
  };

  const say = async (what: mailCoupons.OfferSay) => {
    setBusy('say');
    try {
      const answer = await mailCoupons.sayAboutOffer(deliveryId, what);
      toast.success(answer.text);
      if (answer.removed) { refreshLists(); router.replace(`/app/mailbox/${drawer}`); return; }
      changed((was) => ({ ...was, feedback: answer.feedback }));
      setBusy(null);
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(null);
    }
  };

  const stop = async () => {
    setBusy('stop');
    try {
      const answer = await mailCampaigns.dismissOffer(deliveryId, { stop_business: true });
      refreshLists();
      toast.success(answer.stopped_business?.scope === 'personal'
        ? `${businessName} won't send you notes any more.`
        : `Offers from ${businessName} are stopped for your household.`);
      router.replace(`/app/mailbox/${drawer}`);
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(null);
    }
  };

  const ringShown = live && (read.earnEligible || Boolean(read.result?.earn));
  const sheetHomes = (homeId ? [homeId] : (homes ?? []).filter((h) => h.mail_access === 'open').map((h) => h.home_id)).map((id) => {
    const known = homes?.find((h) => h.home_id === id);
    return { home_id: id, label: known?.name || known?.address_line || null };
  });

  return (
    <Frame drawer={drawer}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: '#d97706' }} aria-hidden="true" />
          <h1 className="truncate text-xs font-bold uppercase tracking-[0.06em] text-app-text-secondary">
            {isCoupon ? 'Coupon' : c.format === 'customer_note' ? 'A note for you' : 'Local offer'} · {businessName}
          </h1>
        </div>
        {ringShown ? <ReadRing fraction={read.activeMs / read.verifiedAfterMs} earn={read.result?.earn ?? null} /> : null}
      </div>

      {redeemed ? (
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 dark:border-emerald-800 dark:bg-emerald-950/30" role="status" data-testid="offer-redeemed">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-emerald-900 dark:text-emerald-100">
              Redeemed at {businessName}{redemption?.discount_applied_cents ? ` · Saved ${formatCents(redemption.discount_applied_cents)}` : ''}
            </p>
            <p className="text-xs text-emerald-800 dark:text-emerald-200">
              {redemption?.redeemed_at ? `${dayText(redemption.redeemed_at)}, ${clock(redemption.redeemed_at)}` : 'Used'}
              {redemption?.where === 'online' ? ' · on Pantopus' : redemption?.where === 'in_store' ? ' · in store' : ''}
            </p>
          </div>
        </div>
      ) : null}
      {expired ? (
        <p className="rounded-2xl border border-app-border bg-app-surface-sunken px-4 py-3 text-sm text-app-text-secondary" role="status">
          This offer ended {dayText(offer.expires_at)}.
        </p>
      ) : null}

      {isCoupon ? (
        <CouponTicket
          business={offer.business}
          discountLabel={c.discount_label as string}
          subline={c.headline || c.subline}
          meta={[distance, c.headline && c.subline ? c.subline : 'Local offer'].filter(Boolean).join(' · ')}
          heroUrl={c.hero_image_url}
          rating={rating}
          daysLeft={live ? offer.days_left : null}
          terms={termsLine(offer)}
          trustText={verification?.text || (offer.business.verified ? 'Verified business' : undefined)}
          ribbon={redeemed ? { text: 'Redeemed', tone: 'success' } : expired ? { text: 'Ended', tone: 'muted' } : saved ? { text: 'Saved', tone: 'success' } : null}
          stub={qr && live && !qrOver ? (
            <>
              <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-[#92400e]">Single-use code</div>
              <div className="break-all font-mono text-[13px] font-extrabold tracking-wider text-[#451a03]" data-testid="offer-code">{qr.manual_code}</div>
            </>
          ) : undefined}
        />
      ) : (
        <article className="overflow-hidden rounded-[18px] border border-app-border bg-app-surface">
          {c.hero_image_url ? <img src={c.hero_image_url} alt="" className="aspect-video w-full object-cover" /> : null}
          <div className="space-y-2 p-4">
            <div className="flex items-center gap-2.5">
              <BusinessMark name={businessName} logoUrl={offer.business.logo_url} size={36} />
              <div className="min-w-0">
                <p className="flex items-center gap-1 text-sm font-bold text-app-text">
                  <span className="truncate">{businessName}</span>
                  {offer.business.verified ? <BadgeCheck className="h-3.5 w-3.5 flex-shrink-0 text-emerald-600" aria-label={verification?.text || 'Verified business'} /> : null}
                  {rating ? <RatingText rating={rating} className="text-xs font-semibold text-amber-600" /> : null}
                </p>
                <p className="text-xs text-app-text-secondary">{[c.format === 'customer_note' ? 'To its customers and followers' : 'To verified homes nearby', distance].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
            {c.headline ? <h2 className="text-xl font-bold leading-snug text-app-text">{c.headline}</h2> : null}
            {c.subline ? <p className="text-sm font-medium text-app-text-strong">{c.subline}</p> : null}
            {c.body ? <p className="whitespace-pre-line text-sm leading-6 text-app-text">{c.body}</p> : null}
          </div>
        </article>
      )}

      {/* The actions, by where the coupon can be used */}
      {live && isCoupon ? (
        <div className={`grid grid-cols-1 gap-2.5 ${canOrder && canQr ? 'sm:grid-cols-[1fr_auto]' : ''}`}>
          {canOrder ? (
            <button type="button" onClick={() => void order()} disabled={busy !== null || held || orderClosed}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50">
              {booking ? <CalendarCheck className="h-4 w-4" aria-hidden="true" /> : <ShoppingBag className="h-4 w-4" aria-hidden="true" />}
              {busy === 'order' ? 'Opening checkout…' : `Order with ${offWords(c.discount_label)}`}
            </button>
          ) : null}
          {canQr ? (
            <button type="button" onClick={() => void showQr()} disabled={busy !== null || held} aria-expanded={qrOpen}
              className={canOrder
                ? 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-app-border bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50'
                : 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50'}>
              <QrCode className="h-4 w-4" aria-hidden="true" />
              {busy === 'qr' ? 'Getting your code…' : qrOpen ? 'Hide QR' : canOrder ? 'Show QR in-store' : 'Show QR at checkout'}
            </button>
          ) : null}
        </div>
      ) : null}
      {live && canOrder && (booking || storefront || orderClosed) ? (
        <p className="-mt-1.5 text-xs text-app-text-secondary" data-testid="offer-order-target">
          {orderClosed
            ? `${businessName} isn't taking orders on Pantopus right now.${canQr ? ' You can still show the QR in store.' : ''}`
            : storefront ? `Opens ${storefront.item_id && c.order_target?.label ? c.order_target.label : `${businessName}'s menu`} with your coupon in the bag.`
            : `Opens ${c.order_target?.label || 'the booking'}${booking?.price_cents ? ` · ${formatCents(booking.price_cents)} before your coupon` : ''}. You pick a time, then pay.`}
        </p>
      ) : null}
      {live && !isCoupon && c.cta_url && c.cta_label ? (
        <a href={c.cta_url} target="_blank" rel="noopener noreferrer" onClick={() => tapped('website')}
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-700">
          {c.cta_label}
        </a>
      ) : null}

      {live && held ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-app-border bg-app-surface-sunken px-3 py-2.5 text-sm text-app-text">
          {/* With no end time an order that was sent has it: that is called off from the order, never from here. */}
          <span>{redemption?.reserved_until ? `A checkout is holding this coupon until ${clock(redemption.reserved_until)}.` : 'An order is using this coupon. If the order ends without it, the coupon comes back.'}</span>
          {redemption?.reserved_until && redemption.reservation_version ? (
            <button type="button" onClick={() => void release(redemption.reservation_version!)} disabled={busy !== null} className="min-h-[44px] font-semibold text-primary-600 hover:underline disabled:opacity-50">
              {busy === 'release' ? 'Letting it go…' : 'Cancel that checkout'}
            </button>
          ) : null}
        </div>
      ) : null}

      {live && qrOpen && !held ? (
        <div ref={qrPanel} className="flex flex-col items-center gap-4 rounded-2xl border border-app-border bg-app-surface p-4 sm:flex-row" data-testid="offer-qr">
          {qr && !qrOver ? (
            <>
              <div className={styles.shimmer}>
                <div className="relative rounded-xl bg-white p-2">
                  <QRCode value={qr.qr_payload} size={148} label={`Coupon QR for ${businessName}`} />
                </div>
              </div>
              <div className="min-w-0 space-y-1.5 text-center text-sm sm:text-left">
                <p className="font-bold text-app-text">Show this to {businessName} staff at checkout</p>
                <p className="text-app-text-secondary">Keep this screen open for staff to scan. The code renews by itself every few minutes.</p>
                <p className="text-app-text-secondary">
                  Or they can type <strong className="font-mono text-base tracking-wider text-app-text">{qr.manual_code}</strong>
                </p>
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">● Live · single use</p>
              </div>
            </>
          ) : (
            <p role="alert" className="text-sm text-app-text">{qrOver ? `This code has run out, and a new one couldn’t be made. ${qrProblem}` : qrProblem || 'Getting your code…'}</p>
          )}
        </div>
      ) : null}

      {/* Fine print: the business's own terms, opened on a tap */}
      {c.fine_print && isCoupon ? (
        <div className="overflow-hidden rounded-2xl border border-app-border bg-app-surface">
          <button type="button" onClick={() => setFinePrintOpen((open) => !open)} aria-expanded={finePrintOpen}
            className="flex min-h-[44px] w-full items-center justify-between px-4 text-left">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-app-text-secondary">Fine print</span>
            <ChevronDown className={`h-4 w-4 text-app-text-secondary transition-transform ${finePrintOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {finePrintOpen ? <p className="whitespace-pre-line px-4 pb-4 text-sm leading-6 text-app-text-strong">{c.fine_print}</p> : null}
        </div>
      ) : null}

      {/* From */}
      {offer.business.username ? (
        <Link href={businessPagePath(offer.business.username, c.format === 'customer_note' ? 'mail_note' : 'mail_offer')} onClick={() => tapped('profile')} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 hover:bg-app-hover">
          <BusinessMark name={businessName} logoUrl={offer.business.logo_url} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-app-text-secondary">From</span>
            <span className="flex items-center gap-1.5 text-sm font-semibold text-app-text">
              <span className="truncate">{businessName}</span>
              {rating ? <RatingText rating={rating} className="text-xs font-semibold text-amber-600" /> : null}
            </span>
            {verification ? (
              <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <BadgeCheck className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" /><span className="truncate">{verification.text}</span>
              </span>
            ) : offer.business.verified ? (
              <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <BadgeCheck className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />Verified business
              </span>
            ) : null}
          </span>
          <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
        </Link>
      ) : null}

      {/* Where and when: the business page's own address and hours */}
      {place && (placeLine(place) || offer.hours?.open_line) ? (
        <div className="space-y-1.5 rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-sm" data-testid="offer-place">
          {placeLine(place) ? (
            <p className="flex items-start gap-2 text-app-text">
              <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
              <span className="min-w-0">
                {placeLine(place)}
                {distance ? <span className="text-app-text-secondary"> · {distance}{place.approximate ? ' or so' : ''} from your home</span> : null}
              </span>
            </p>
          ) : null}
          {offer.hours?.open_line ? (
            <p className="flex items-start gap-2">
              <Clock className="mt-0.5 h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
              <span className={offer.hours.open_now ? 'font-medium text-emerald-700 dark:text-emerald-300' : 'text-app-text-secondary'}>{offer.hours.open_line}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {/* The calm controls */}
      <div className="flex gap-2">
        {isCoupon ? (
          saved ? (
            <Link href={`/app/mailbox/home/${offer.vault_mail_id}`} className={chip}>
              <BookmarkCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" /> In your Vault
            </Link>
          ) : (
            <button type="button" onClick={() => void save()} disabled={busy !== null || !live} className={chip}>
              <Bookmark className="h-4 w-4" aria-hidden="true" /> {busy === 'save' ? 'Saving…' : 'Save to Vault'}
            </button>
          )
        ) : null}
        {directions ? (
          <MapsButton place={directions} onPress={() => tapped('directions')} className={chip}>
            <MapPin className="h-4 w-4" aria-hidden="true" /> Directions
          </MapsButton>
        ) : null}
        {offer.creative.format !== 'customer_note' && live ? (
          <button type="button" onClick={() => void share()} disabled={busy !== null} className={chip}>
            <Share2 className="h-4 w-4" aria-hidden="true" /> {busy === 'share' ? 'Sharing…' : 'Share with household'}
          </button>
        ) : null}
      </div>

      {offer.why ? (
        <section className="space-y-2 rounded-2xl border border-app-border bg-app-surface p-4" aria-labelledby="offer-why" data-testid="offer-why">
          <h2 id="offer-why" className="text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary">Why am I seeing this?</h2>
          <p className="text-sm leading-6 text-app-text">{offer.why.text}</p>
          <p className="text-sm leading-6 text-app-text-secondary">{offer.why.privacy}</p>
        </section>
      ) : null}
      {offer.feedback_choices?.length ? (
        <section className="space-y-2.5 rounded-2xl border border-app-border bg-app-surface p-4" aria-labelledby="offer-useful" data-testid="offer-useful">
          <h2 id="offer-useful" className="text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary">Is this useful?</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="offer-useful">
            {offer.feedback_choices.map((choice) => (
              <button key={choice.key} type="button" onClick={() => void say(choice.key)} disabled={busy !== null} aria-pressed={offer.feedback === choice.key}
                className={`min-h-[40px] rounded-full border px-3.5 text-sm font-semibold disabled:opacity-50 ${offer.feedback === choice.key ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>{choice.label}</button>
            ))}
          </div>
          <p className="text-xs text-app-text-secondary">{businessName} never sees this.</p>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-app-border pt-3 text-sm">
        <button type="button" onClick={() => void stop()} disabled={busy !== null} className="min-h-[40px] text-app-text-secondary hover:text-red-600 disabled:opacity-50">
          {busy === 'stop' ? 'Stopping…' : `Stop ${c.format === 'customer_note' ? 'notes' : 'offers'} from ${businessName}`}
        </button>
        {sheetHomes.length > 0 && c.format !== 'customer_note' ? (
          <button type="button" onClick={() => setSettingsOpen(true)} className="min-h-[40px] font-semibold text-primary-600 hover:underline">
            Household offer settings
          </button>
        ) : null}
      </div>

      <OfferSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} homes={sheetHomes} initialHomeId={homeId} />
    </Frame>
  );
}

const chip = 'inline-flex min-h-[56px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-1 rounded-xl border border-app-border bg-app-surface px-2 py-1.5 text-center text-xs font-semibold leading-tight text-app-text hover:bg-app-hover disabled:opacity-50';

/** The detail pane's chrome, as a letter's: a back bar on phones, the content in a column. */
function Frame({ drawer, children }: { drawer: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <div className="flex h-full flex-col md:overflow-hidden">
      <div className="flex flex-shrink-0 items-center px-2 py-1.5 md:hidden">
        <button type="button" onClick={() => router.push(`/app/mailbox/${drawer}`)}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-medium text-app-text-secondary hover:bg-app-hover hover:text-app-text">
          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          Mail
        </button>
      </div>
      <div className="flex-1 md:min-h-0 md:overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl space-y-3.5 px-4 pb-24 pt-2 md:pt-5">{children}</div>
      </div>
    </div>
  );
}
