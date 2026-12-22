"use client";

// G3 — Team Booking Availability. When each person on the team can be booked.
// Reads the business's members and the per-member free grids (GET
// /team-availability, business-only: the opening hours, less the person's own
// hours and bookings) to render each member, their free-day summary and a
// coverage strip. Business violet accents.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "@/components/scheduling/OwnerLink";
import { CalendarX, ChevronRight, Info } from "lucide-react";
import * as api from "@pantopus/api";
import type { TeamAvailability } from "@pantopus/types";
import { PillarThemeProvider } from "@/components/scheduling/PillarThemeProvider";
import { SchedulingOwnerProvider } from "@/components/scheduling/SchedulingOwnerProvider";
import { detectTimezone } from "@/components/scheduling/TimezoneSelector";
import { decodeError } from "@/components/scheduling/decodeError";
import ErrorState from "@/components/ui/ErrorState";
import { fetchMe } from "@/lib/me";
import {
  AccentOverline,
  BusinessSwitcher,
  Card,
  MemberAvatar,
  Note,
  Skeleton,
} from "./ui";
import AssignmentSection from "./AssignmentSection";
import AccessNeeded from "@/components/scheduling/AccessNeeded";
import { useBusinessOwner } from "./owner";
import {
  coverageFromFreeByMember,
  freeWeekdaysLabel,
  gapLabel,
  rosterFromMembers,
  type TeamMemberView,
} from "./members";

function rangeFromToday(days: number): { from: string; to: string } {
  const from = new Date();
  const to = new Date();
  to.setDate(to.getDate() + days);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(from), to: iso(to) };
}

function MemberRow({
  member,
  freeLabel,
  last,
}: {
  member: TeamMemberView;
  freeLabel: string;
  last: boolean;
}) {
  return (
    <Link
      href={`/app/scheduling/business/members/${encodeURIComponent(member.id)}/hours`}
      className={
        "flex items-center gap-3 px-4 py-3 transition-colors hover:bg-app-hover" +
        (last ? "" : " border-b border-app-border")
      }
    >
      <MemberAvatar id={member.id} name={member.name} size="lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-app-text">
          {member.name}
          {member.isYou && (
            <span className="ml-1.5 text-[10px] font-bold uppercase text-app-business">
              You
            </span>
          )}
        </span>
        <span className="block truncate text-[11px] text-app-text-secondary">
          {freeLabel}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 text-app-text-muted" aria-hidden />
    </Link>
  );
}

function CoverageStrip({
  gaps,
  hasWeekdayGap,
}: {
  gaps: number[];
  hasWeekdayGap: boolean;
}) {
  if (gaps.length === 0) return null;
  if (hasWeekdayGap) {
    return (
      <Note tone="warning" icon={CalendarX}>
        {gapLabel(gaps)} have no coverage — add hours for at least one member.
      </Note>
    );
  }
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border border-app-border bg-app-surface px-3.5 py-3 shadow-sm">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-app-surface-sunken text-app-text-secondary">
        <CalendarX className="h-4 w-4" aria-hidden />
      </span>
      <span className="text-xs font-medium leading-tight text-app-text-strong">
        No one is available {gapLabel(gaps).toLowerCase()}.
      </span>
    </div>
  );
}

export default function TeamAvailabilityGrid() {
  const biz = useBusinessOwner();
  const owner = biz.owner;

  const [roster, setRoster] = useState<TeamMemberView[]>([]);
  const [avail, setAvail] = useState<TeamAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const tz = useMemo(() => detectTimezone(), []);
  const range = useMemo(() => rangeFromToday(13), []);

  const load = useCallback(async () => {
    if (!owner?.ownerId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [team, me] = await Promise.all([
        api.businessIam.getTeamMembers(owner.ownerId),
        fetchMe().catch(() => null),
      ]);
      setRoster(rosterFromMembers(team.members, me?.id));
      // team-availability is business-only; surface its error inline but keep
      // the roster visible.
      try {
        const a = await api.scheduling.getTeamAvailability(
          { ...range, tz },
          owner,
        );
        setAvail(a);
      } catch {
        setAvail({ members: [], freeByMember: {} });
      }
    } catch (err) {
      setError(decodeError(err).message);
    } finally {
      setLoading(false);
    }
  }, [owner, range, tz]);

  useEffect(() => {
    void load();
  }, [load]);

  const coverage = useMemo(
    () =>
      coverageFromFreeByMember(
        avail?.freeByMember,
        roster.map((m) => m.id),
        range.from,
        range.to,
      ),
    [roster, avail, range],
  );

  // ── States ────────────────────────────────────────────────────────────────

  if (biz.loading || (loading && owner)) {
    return <TeamSkeleton switcher={biz.options.length > 1} />;
  }

  if (biz.problem) {
    return (
      <div className="mx-auto max-w-2xl">
        <Header
          options={biz.options}
          activeId={null}
          onSwitch={biz.setActiveId}
        />
        <AccessNeeded
          problem={biz.problem}
          onRetry={biz.retry}
          above={biz.options.length > 0}
        />
      </div>
    );
  }

  if (biz.unavailable || !owner) {
    return (
      <div className="mx-auto max-w-2xl">
        <Header
          options={biz.options}
          activeId={biz.active?.id ?? null}
          onSwitch={biz.setActiveId}
        />
        <Note tone="info" icon={Info}>
          Team booking availability is available once you own or join a
          business.
        </Note>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-2xl">
        <Header
          options={biz.options}
          activeId={biz.active?.id ?? null}
          onSwitch={biz.setActiveId}
        />
        <ErrorState message={error} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <PillarThemeProvider pillar="business">
      <SchedulingOwnerProvider owner={owner}>
      <div className="mx-auto max-w-2xl space-y-3">
        <Header
          options={biz.options}
          activeId={biz.active?.id ?? null}
          onSwitch={biz.setActiveId}
        />

        <Note tone="info" icon={Info}>
          Customers can book while you’re open. Someone with hours of their own
          is booked only when those are free too.
        </Note>

        <section>
          <AccentOverline className="pb-2">Team</AccentOverline>
          {roster.length === 0 ? (
            <Card>
              <div className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
                <p className="text-sm font-semibold text-app-text">
                  No team members yet
                </p>
                <p className="max-w-xs text-xs text-app-text-secondary">
                  Invite members to your business to assign and rotate bookings.
                </p>
              </div>
            </Card>
          ) : (
            <Card>
              {roster.map((m, i) => (
                <MemberRow
                  key={m.id}
                  member={m}
                  freeLabel={freeWeekdaysLabel(avail?.freeByMember?.[m.id])}
                  last={i === roster.length - 1}
                />
              ))}
            </Card>
          )}
        </section>

        <CoverageStrip
          gaps={coverage.gaps}
          hasWeekdayGap={coverage.hasWeekdayGap}
        />

        {roster.length > 0 && <AssignmentSection owner={owner} roster={roster} />}
      </div>
      </SchedulingOwnerProvider>
    </PillarThemeProvider>
  );
}

function Header({
  options,
  activeId,
  onSwitch,
}: {
  options: { id: string; name: string }[];
  activeId: string | null;
  onSwitch: (id: string) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-app-business">
          Business
        </p>
        <h1 className="text-xl font-bold text-app-text">
          Booking availability
        </h1>
      </div>
      <BusinessSwitcher
        options={options}
        activeId={activeId}
        onChange={onSwitch}
      />
    </div>
  );
}

function TeamSkeleton({ switcher }: { switcher: boolean }) {
  return (
    <div className="mx-auto max-w-2xl space-y-3" aria-hidden>
      <div className="flex items-start justify-between">
        <div>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="mt-2 h-6 w-44" />
        </div>
        {switcher && <Skeleton className="h-7 w-28 rounded-full" />}
      </div>
      <Skeleton className="h-12 w-full rounded-xl" />
      <Card>
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={
              "flex items-center gap-3 px-4 py-3.5" +
              (i === 3 ? "" : " border-b border-app-border")
            }
          >
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1">
              <Skeleton className="h-3 w-2/5" />
              <Skeleton className="mt-1.5 h-2 w-3/5" />
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}
