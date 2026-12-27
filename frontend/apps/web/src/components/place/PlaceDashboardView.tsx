// ============================================================
// PlaceDashboardView — the presentational dashboard.
//
// Renders the trust header (+ multi-home switcher), the Today's Pulse
// hero, and the launch-set groups (data-driven from the PlaceIntelligence
// contract). For a claimed (T3) place it adds the verify nudge and the
// Band-D "Locked until you verify" group — both opening the verification
// prompt sheet (B1), which routes into the existing verification pages
// and returns to the now-verified dashboard. For a verified (T4) place it
// shows the Identity group (verified status + residency letter).
//
// Pure: it takes the already-fetched intelligence so it's trivial to
// preview and test. The container (PlaceDashboard) owns fetching + states.
// ============================================================

'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Clock, Compass, ChevronRight, ShieldCheck } from 'lucide-react';
import type { PlaceIntelligence } from '@pantopus/types';
import type { VerifyOptions } from '@pantopus/api';
import { Group, HeroCard, PlaceHeader, VerifyBanner, type PlaceSwitcherHome } from '@/components/archetypes/place';
import JustMovedCard from './JustMovedCard';
import Overline from '@/components/archetypes/primitives/Overline';
import BallotCard, { ballotCardData } from '@/components/ballot/BallotCard';
import { derivePulse, isUnavailableSection, renderSection, renderVerifyLocked, sectionTitle } from './presentation';
import { IdentityGroup } from './PlaceIdentitySection';
import { GROUP_TO_SLUG } from './detail/sections';
import { claimWaitingLabel } from '@/components/homes/ClaimApprovalChecklist';
import type { MyClaim } from '@/lib/myHomes';
import TaxAppealButton from '@/components/taxAppeal/TaxAppealButton';
import SaleQuestionCard from './fastVerify/SaleQuestionCard';
import { claimHasDocument, claimOwnerCheck, ownerLabel } from './fastVerify/ownerCheck';

// Opened by a tap, so they come after the page's first scripts.
const VerifyPromptSheet = dynamic(() => import('./VerifyPromptSheet'), { ssr: false });
const GovernmentsSheet = dynamic(() => import('@/components/ballot/GovernmentsSheet'), { ssr: false });

export interface PlaceDashboardViewProps {
  intelligence: PlaceIntelligence;
  /** The active home; needed to route the verification flow (B1 sheet). */
  homeId: string;
  /** The home for the cards' own links; null when it is the primary one, which they open without `?home=`. */
  linkHomeId?: string | null;
  /** Resident initials for the avatar; falls back to a neutral glyph. */
  userInitials?: string;
  /** Tap-through to a group-detail page (W2.3). Cards only show the
   *  chevron when their group has a detail screen. */
  onOpenSection?: (slug: string) => void;
  /** "Set your pickup day": Today with the pickup editor open. */
  onSetPickupDay?: () => void;
  /** What the hero opens: the full Today's Pulse stream (W2.5), or Today where the place has no Pulse. */
  onOpenPulse?: () => void;
  /** "Try again" on a section that failed to load: re-read the place. */
  onRetry?: () => void;
  /** A re-read is in flight (failed sections show loading). */
  retrying?: boolean;
  /** The resident's places — when 2+, the header opens the multi-home switcher. */
  switchHomes?: PlaceSwitcherHome[];
  /** The home Place opens on and Today follows, and the way to make the shown one it. */
  defaultHomeId?: string | null;
  onMakeDefaultHome?: (id: string) => Promise<void>;
  /** The home currently shown (highlighted in the switcher). */
  activeHomeId?: string | null;
  /** The active home's move-in date; a recent one shows the first-week checklist. */
  moveInDate?: string | null;
  /** Switch the active place — re-queries the contract for it. */
  onSwitchHome?: (id: string) => void;
  /** Claim or verify another address. */
  onAddPlace?: () => void;
  /** Verify a Home that's set up but not verified (T1) by mail. */
  onVerifyByMail?: () => void;
  /** A claim in review: `intelligence` is the Home's public view, with no household tools or verify steps. */
  claim?: MyClaim | null;
  /** The claim's status, checklist and Withdraw (My Homes). */
  onOpenClaimStatus?: () => void;
  /** Verified neighbors ("Verified homes nearby" and the invite), from the container, which reads the invite link. */
  neighbors?: ReactNode;
  /** The server's verify-options answer (FASTVERIFY); null while the faster verification is off. */
  verifyOptions?: VerifyOptions | null;
  /** The verify-options answer hasn't come yet: a verified place shows no Identity group until it knows how. */
  verifyLoading?: boolean;
  /** Open the verify sheet once (Add Home in two steps lands here); then `onAutoOpened` drops the request. */
  autoOpenVerify?: boolean;
  onAutoOpened?: () => void;
}

export default function PlaceDashboardView({
  intelligence,
  homeId,
  linkHomeId = null,
  userInitials,
  onOpenSection,
  onSetPickupDay,
  onOpenPulse,
  onRetry,
  retrying = false,
  switchHomes,
  defaultHomeId,
  onMakeDefaultHome,
  activeHomeId,
  moveInDate = null,
  onSwitchHome,
  onAddPlace,
  onVerifyByMail,
  claim = null,
  onOpenClaimStatus,
  neighbors = null,
  verifyOptions = null,
  verifyLoading = false,
  autoOpenVerify = false,
  onAutoOpened,
}: PlaceDashboardViewProps) {
  const [verifyOpen, setVerifyOpen] = useState(false);
  // VERIFY2: a claimed home's owner check says what the claim waits on.
  const ownerCheck = claim ? claimOwnerCheck(claim) : null;
  const ownerWaiting = ownerCheck ? ownerLabel(ownerCheck, claimHasDocument(claim)) : null;
  const openVerify = () => setVerifyOpen(true);
  const [governmentsOpen, setGovernmentsOpen] = useState(false);

  // Ballot P0: when the server sends the "Your ballot" card (ballot_p0),
  // it leads the page under "This season" and leaves the civic group.
  const electionSection = intelligence.groups.flatMap((g) => g.sections).find((s) => s.id === 'civic_election');
  const ballot = electionSection && electionSection.status === 'ready' ? ballotCardData(electionSection.data) : null;
  const groups = ballot
    ? intelligence.groups
      .map((g) => ({ ...g, sections: g.sections.filter((s) => s.id !== 'civic_election') }))
      .filter((g) => g.sections.length > 0)
    : intelligence.groups;

  const pulse = derivePulse(intelligence);
  // The first-week card ticks "Set your pickup day" itself once the
  // calendar runs on the household's own day rather than a city default.
  const calendar = intelligence.groups.flatMap((g) => g.sections).find((s) => s.id === 'address_calendar');
  const needsPickupDay =
    calendar && calendar.status === 'ready' && calendar.data ? (calendar.data as { needs_pickup_day?: boolean }).needs_pickup_day ?? null : null;
  const tier = intelligence.tier;
  const status = tier === 'T4' ? 'verified' : tier === 'T3' ? 'claimed' : 'none';

  // Identity / Band-D isn't in the contract yet (launch set is Band A), so
  // we derive the verify entry (T3) and the available identity rows (T4)
  // from the resolved tier. The verify nudge + locked cards open the B1
  // prompt sheet; skip the client identity group if a wave starts serving one.
  // Guests and service providers aren't residents, so they get no verify prompts.
  const canVerify = !claim && !(tier === 'T3' && intelligence.verify_available === false);
  const showVerify = tier === 'T3' && canVerify;
  // A Home set up but not yet verified (T1) is verified by mail next, so
  // its locked cards go to the postcard rather than to another claim. At T3
  // and T4 the only Band B/C lock is an owner-only item waiting for the
  // ownership review, which nothing here can speed up, so it has no button.
  const setupStage = tier === 'T1';
  const hasServerIdentity = intelligence.groups.some((g) => g.group === 'identity');
  const showIdentity = tier === 'T4' && !hasServerIdentity;

  // Add Home in two steps ends here with the verify sheet open (only where it would show at all).
  useEffect(() => {
    if (!autoOpenVerify) return;
    if (showVerify) setVerifyOpen(true);
    onAutoOpened?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenVerify]);

  return (
    <div className="flex flex-col">
      <PlaceHeader
        address={intelligence.place.label}
        status={status}
        initials={userInitials ?? ''}
        switchHomes={switchHomes}
        defaultHomeId={defaultHomeId}
        onMakeDefaultHome={onMakeDefaultHome}
        activeHomeId={activeHomeId}
        onSwitchHome={onSwitchHome}
        onAddPlace={onAddPlace}
      />

      {claim ? null : <SaleQuestionCard homeId={homeId} address={intelligence.place.label} options={verifyOptions} className="mt-4" />}

      {claim ? (
        <div className="mt-4">
          {/* The apps' words for what the claim waits on; My Homes has its checklist. */}
          <VerifyBanner
            icon={Clock}
            title={ownerCheck?.state === 'waiting' ? `You're confirmed as the owner of record. ${ownerWaiting}.`
              : `Your claim is in review. ${ownerWaiting ?? claimWaitingLabel(claim)}.`}
            cta="Check claim status"
            onClick={() => onOpenClaimStatus?.()}
          />
        </div>
      ) : showVerify ? (
        <div className="mt-4">
          <VerifyBanner onClick={openVerify} testId="place.verifyAddress" />
        </div>
      ) : null}

      <div className={showVerify || claim ? 'mt-3' : 'mt-4'}>
        {/* Movers first (Wedge v2 D5): the first-week checklist for a recent move-in. */}
        <JustMovedCard homeId={homeId} linkHomeId={linkHomeId} moveInDate={moveInDate} needsPickupDay={needsPickupDay} className="mb-4" />
        {/* The privacy mirror (Wedge v2 §2): one tap to see yourself as a neighbor does. */}
        {claim ? null : (
          <Link
            href={`/app/homes/${homeId}/privacy`}
            className="mb-4 flex items-center gap-2 rounded-xl border border-app-border bg-app-surface-sunken px-3.5 py-2.5 text-[13px] text-app-text-secondary hover:text-app-text"
          >
            <ShieldCheck size={15} strokeWidth={2.25} className="shrink-0 text-app-home" />
            <span className="flex-1">Private by default. See what others see of this address.</span>
            <ChevronRight size={15} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
          </Link>
        )}
        <HeroCard
          variant={pulse.variant}
          title={pulse.title}
          chip={pulse.chip}
          mainIcon={pulse.mainIcon}
          nudge={pulse.nudge}
          onOpen={onOpenPulse}
        />
        {/* Property tax is the owner's to question: whoever rents, or only visits, isn't sent there. */}
        {intelligence.viewer?.role === 'renter' || intelligence.viewer?.role === 'nonresident' ? null : <TaxAppealButton homeId={linkHomeId} className="mt-3" />}
      </div>

      <div className="mt-6">
        {ballot ? (
          <div className="mb-6">
            <Overline as="div" className="mb-4 tracking-[0.08em]">This season</Overline>
            <BallotCard
              data={ballot}
              asOf={electionSection?.as_of ?? null}
              onOpenGovernments={ballot.governments ? () => setGovernmentsOpen(true) : undefined}
            />
          </div>
        ) : null}
        {groups.map((group, gi) => {
          const slug = GROUP_TO_SLUG[group.group];
          const onOpen = slug && onOpenSection ? () => onOpenSection(slug) : undefined;
          // Only the household sets its pickup day: not a guest, nor someone whose claim is in review.
          const setsPickupDay = !claim && intelligence.viewer?.role !== 'nonresident';
          return (
            // Staggered entrance — decorative; reduced-motion gets it static.
            <div
              key={group.group}
              className="motion-safe:animate-[fadeInUp_0.35s_ease-out_both]"
              style={{ animationDelay: `${Math.min(gi, 6) * 55}ms` }}
            >
              <Group label={group.label}>
                {(() => {
                  // Two or more empty sections in a group fold into one row;
                  // a single one keeps its card so the group never looks bare.
                  const unavailable = group.sections.filter(isUnavailableSection);
                  const fold = unavailable.length >= 2;
                  // One section's reason must not be printed under another's name.
                  const reasons = Array.from(new Set(unavailable.map((s) => s.unavailable_reason).filter(Boolean)));
                  const sharedReason = reasons.length === 1 ? reasons[0] ?? null : null;
                  return (
                    <>
                      {group.sections
                        .filter((section) => !fold || !isUnavailableSection(section))
                        .map((section) => (
                          <Fragment key={section.id}>{renderSection(section, {
                            setsPickupDay,
                            // The row that says "Set your pickup day" opens the place to set it, not the top of Today.
                            onOpen: section.id === 'address_calendar' && setsPickupDay && onSetPickupDay
                              && (section.data as { needs_pickup_day?: boolean } | null)?.needs_pickup_day === true ? onSetPickupDay : onOpen,
                            onVerify: canVerify ? (setupStage ? onVerifyByMail : openVerify) : undefined,
                            verifyFirst: setupStage,
                            onRetry,
                            retrying,
                          })}</Fragment>
                        ))}
                      {fold ? <CoverageRow titles={unavailable.map((s) => sectionTitle(s.id))} reason={sharedReason} onOpen={onOpen} /> : null}
                    </>
                  );
                })()}
              </Group>
            </div>
          );
        })}

        {showVerify ? (
          <Group label="Locked until you verify">{renderVerifyLocked(openVerify)}</Group>
        ) : null}
        {/* Verified by a fast check, residency letters need a mailed code: nothing is offered until we know. */}
        {showIdentity && !verifyLoading ? (
          <IdentityGroup offersLetter={intelligence.viewer?.role !== 'nonresident'} homeId={homeId} linkHomeId={linkHomeId} verifyOptions={verifyOptions} />
        ) : null}
        {/* "Verified homes nearby" and the invite on the person's own home, not a claim still in review. */}
        {claim ? null : neighbors}

        {/*
          THE ONLY WAY INTO SCOUT ON A PHONE.
          The nav rail that carries it is `hidden lg:block`, so without
          this row the surface existed and was unreachable on the device
          most of this product is used on. It sits last on purpose: the
          dashboard is about the place you live, and this is the one link
          that is about somewhere else.
        */}
        <Link
          href="/app/place/scout"
          className="flex items-center gap-3 mt-6 p-4 rounded-2xl bg-app-surface border border-app-border shadow-sm hover:bg-app-hover transition"
        >
          <span className="inline-flex items-center justify-center shrink-0 w-11 h-11 rounded-xl bg-app-home-bg text-app-home">
            <Compass size={22} strokeWidth={2} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15.5px] font-semibold text-app-text -tracking-[0.01em]">
              Looking at somewhere else?
            </span>
            <span className="block text-[12.5px] text-app-text-muted mt-0.5">
              Check an address you are considering, and what to ask before you sign
            </span>
          </span>
          <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
        </Link>
      </div>

      {showVerify ? (
        <VerifyPromptSheet
          open={verifyOpen}
          onClose={() => setVerifyOpen(false)}
          homeId={homeId}
          address={intelligence.place.label}
          verifyOptions={verifyOptions}
        />
      ) : null}

      {ballot?.governments ? (
        <GovernmentsSheet
          open={governmentsOpen}
          onClose={() => setGovernmentsOpen(false)}
          governments={ballot.governments}
          address={intelligence.place.line1 || intelligence.place.label}
        />
      ) : null}
    </div>
  );
}

/**
 * One quiet row standing in for every section this address has no data
 * for yet. Lists them by name so the reader knows what is coming rather
 * than scrolling past a wall of "Not available for your area yet".
 */
function CoverageRow({ titles, reason, onOpen }: { titles: string[]; reason: string | null; onOpen?: () => void }) {
  const list = titles.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more`;
  const body = (
    <>
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-medium text-app-text">Coverage is expanding here</div>
        <div className="text-[13px] text-app-text-muted mt-0.5">
          {list} — {reason ?? 'not published for this area yet. We add sources as they open.'}
        </div>
      </div>
      {onOpen ? <ChevronRight size={18} className="text-app-text-muted flex-shrink-0" aria-hidden /> : null}
    </>
  );
  const cls = 'flex items-center gap-3 rounded-2xl border border-dashed border-app bg-surface-muted px-4 py-3 text-left';
  return onOpen ? (
    <button type="button" onClick={onOpen} className={`${cls} w-full`} data-testid="coverage-row">
      {body}
    </button>
  ) : (
    <div className={cls} data-testid="coverage-row">{body}</div>
  );
}

