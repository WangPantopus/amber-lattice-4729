"use client";

// Another time for one visit, from My day: up to three times, then exactly what happens, then a yes or "Not now".
// The server reads the visit, keeps the proposal and does the move (services/ai/visitProposals.js). Nothing here sends
// terms with the yes, and an answer that got lost is looked up, never sent again by itself.

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ai } from "@pantopus/api";
import BottomSheet from "@/components/ui/BottomSheet";
import { formatDayDate, formatTime, tzAbbrev } from "./format";

type Visit = { id: string; service_name: string; start_at: string; end_at: string };
type Failure = { message?: string; code?: string; statusCode?: number; data?: { proposal?: ai.VisitProposal } };

const filled = "inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60";
const plain = "inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-app-border px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-60";

const clock = (time: { start_at: string; end_at: string }, tz: string) =>
  `${formatTime(time.start_at, tz)} – ${formatTime(time.end_at, tz)} ${tzAbbrev(time.start_at, tz)}`;

const TITLES: Record<ai.VisitProposalStatus, string> = {
  open: "Move this visit?",
  checking: "Checking…",
  moved: "Visit moved",
  not_moved: "Visit not moved",
  changed: "This visit changed",
  expired: "This suggestion is too old",
  set_aside: "You chose another time",
  dismissed: "Nothing changed",
};

export default function VisitTimeSheet({ businessId, visit, tz, onClose, onRefused, onChanged }: {
  businessId: string;
  visit: Visit;
  tz: string;
  onClose: () => void;
  /** This person can't do this here any more: their role, the business on the screen or the feature changed. */
  onRefused: (message: string) => void;
  /** The visit may be at another time now. */
  onChanged: () => void;
}) {
  const [proposal, setProposal] = useState<ai.VisitProposal | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refused = (error: Failure) => {
    const gone = error.statusCode === 403 || error.code === "OTHER_BUSINESS" || error.code === "BUSINESS_ASK_OFF";
    if (gone) onRefused(error.message || "You can’t change this visit any more.");
    return gone;
  };
  const show = (next: ai.VisitProposal) => {
    setProposal(next);
    if (next.status === "moved" || next.status === "changed" || next.status === "not_moved") onChanged();
  };

  const times = useQuery({
    queryKey: ["ai", "visit-times", businessId, visit.id, visit.start_at],
    queryFn: () => ai.getVisitTimes(visit.id, businessId),
    enabled: !proposal,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const timesError = times.error as Failure | null;
  const handlers = useRef({ refused, show });
  useEffect(() => { handlers.current = { refused, show }; });
  useEffect(() => { if (timesError) handlers.current.refused(timesError); }, [timesError]);

  // Each step begins with its heading, for a keyboard and a screen reader.
  const status = proposal?.status ?? null;
  useEffect(() => { if (status) heading.current?.focus(); }, [status, proposal?.id]);

  // Runs out on the screen too, and "checking" ends by itself. Both only read.
  const proposalId = proposal?.id;
  const expiresAt = proposal?.expires_at;
  useEffect(() => {
    if (!proposalId || !expiresAt || busy || (status !== "open" && status !== "checking")) return;
    const wait = status === "checking" ? 10_000 : Math.max(Date.parse(expiresAt) - Date.now(), 0) + 1_000;
    let stopped = false;
    let timer: number | undefined;
    const look = async () => {
      try {
        const { proposal: next } = await ai.getVisitProposal(proposalId, businessId);
        if (stopped) return;
        handlers.current.show(next);
        if (next.status !== status) return;
      } catch (error) {
        if (stopped || handlers.current.refused(error as Failure)) return;
      }
      timer = window.setTimeout(look, 10_000);
    };
    timer = window.setTimeout(look, wait);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [proposalId, expiresAt, status, businessId, busy]);

  const run = async (name: string, ask: () => Promise<{ proposal: ai.VisitProposal }>, failed: (error: Failure) => void) => {
    if (busy) return;
    setBusy(name);
    setProblem(null);
    try {
      const { proposal: next } = await ask();
      if (!alive.current) return;
      if (name === "dismiss" && next.status !== "moved" && next.status !== "checking") onClose();
      else show(next);
    } catch (caught) {
      const error = caught as Failure;
      if (!alive.current || refused(error)) return;
      if (error.data?.proposal) show(error.data.proposal);
      else failed(error);
    } finally {
      if (alive.current) setBusy(null);
    }
  };
  const say = (error: Failure) => setProblem(error.message || "That didn’t work. Please try again.");

  const choose = (startAt: string) => run(startAt, () => ai.proposeVisitTime(visit.id, businessId, startAt), (error) => {
    say(error);
    void times.refetch();
  });
  const look = (id: string) => run("look", () => ai.getVisitProposal(id, businessId), say);
  const approve = (current: ai.VisitProposal) => run("approve", () => ai.approveVisitProposal(current.id, businessId), (error) => {
    // No answer, or the server couldn't say: the visit may have moved.
    if (!error.statusCode || error.statusCode >= 500) {
      setProposal({ ...current, status: "checking", message: "We don’t know yet if the visit moved. Don’t move it again. We are checking." });
    } else say(error);
  });
  // Without an answer nothing moves, so the card closes even when this can't be saved.
  const notNow = (current: ai.VisitProposal) => run("dismiss", () => ai.dismissVisitProposal(current.id, businessId), onClose);
  const again = () => { setProposal(null); setProblem(null); };

  const close = () => { if (busy !== "approve") onClose(); };
  const offered = times.data?.times ?? [];

  return (
    <BottomSheet open onClose={close} title="Suggest another time" subhead={visit.service_name || "Visit"} tall>
      {problem && <p role="alert" className="mb-3 rounded-xl border border-app-border bg-app-error-bg px-3 py-2 text-sm font-medium text-app-error">{problem}</p>}
      {!proposal ? (
        <div className="space-y-3">
          <p className="text-sm text-app-text-secondary">
            Now: <span className="font-semibold text-app-text">{formatDayDate(visit.start_at, tz)}, {clock(visit, tz)}</span>
          </p>
          {timesError ? (
            <>
              <p role="alert" className="text-sm text-app-text">{timesError.message || "We couldn’t find free times."}</p>
              <button type="button" className={plain} onClick={() => void times.refetch()}>Try again</button>
            </>
          ) : times.isFetching || !times.data ? (
            <p role="status" className="py-4 text-sm text-app-text-secondary">Looking for free times…</p>
          ) : offered.length === 0 ? (
            <p role="status" className="py-4 text-sm text-app-text">No free times in the next two weeks. Open the booking to choose a later day.</p>
          ) : (
            <>
              <p id="visit-times" className="text-sm text-app-text">These times are free. Choose one to see what happens. Nothing moves yet.</p>
              <ul aria-labelledby="visit-times" className="space-y-2">
                {offered.map((time) => (
                  <li key={time.start_at}>
                    <button type="button" disabled={Boolean(busy)} onClick={() => void choose(time.start_at)}
                      className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-3 rounded-xl border border-app-border px-4 py-2 text-left text-sm text-app-text hover:bg-app-hover disabled:opacity-60">
                      <span className="font-semibold">{formatDayDate(time.start_at, tz)}</span>
                      <span className="tabular-nums">{clock(time, tz)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <h4 ref={heading} tabIndex={-1} className="text-lg font-semibold text-app-text outline-none">{TITLES[proposal.status]}</h4>
            {proposal.message && <p role="status" className="mt-1 text-sm text-app-text">{proposal.message}</p>}
          </div>
          <dl className="space-y-3 rounded-2xl border border-app-border p-4 text-sm">
            {[
              ["Business", proposal.business.name],
              ["Customer", proposal.visit.customer_name],
              ["Who does it", proposal.visit.with_name],
              [proposal.status === "open" ? "Now" : "Old time", `${formatDayDate(proposal.from.start_at, tz)}, ${clock(proposal.from, tz)}`],
              [proposal.status === "open" || proposal.status === "moved" ? "New time" : "Asked for", `${formatDayDate(proposal.to.start_at, tz)}, ${clock(proposal.to, tz)}`],
            ].filter(([, value]) => value).map(([name, value]) => (
              <div key={name} className="flex gap-4">
                <dt className="w-24 shrink-0 text-app-text-secondary">{name}</dt>
                <dd className={`min-w-0 flex-1 break-words text-app-text ${name === "New time" ? "font-semibold" : ""}`}>{value}</dd>
              </div>
            ))}
          </dl>
          {(proposal.customer_line || proposal.notes.length > 0) && (
            <div className="space-y-2 text-sm text-app-text">
              {proposal.customer_line && <p className="break-words">{proposal.customer_line}</p>}
              {proposal.notes.map((note) => <p key={note}>{note}</p>)}
            </div>
          )}
          {proposal.status === "open" ? (
            <div className="space-y-2">
              <p className="text-xs text-app-text-secondary">You can approve this until {formatTime(proposal.expires_at, tz)}.</p>
              <button type="button" className={filled} disabled={Boolean(busy)} onClick={() => void approve(proposal)}>{busy === "approve" ? "Moving the visit…" : "Approve"}</button>
              <button type="button" className={plain} disabled={Boolean(busy)} onClick={() => void notNow(proposal)}>Not now</button>
              <button type="button" className="min-h-11 w-full text-sm font-semibold text-primary-600 disabled:opacity-60" disabled={Boolean(busy)} onClick={again}>Choose another time</button>
            </div>
          ) : proposal.status === "checking" ? (
            <button type="button" className={plain} disabled={Boolean(busy)} onClick={() => void look(proposal.id)}>{busy ? "Checking…" : "Check now"}</button>
          ) : (
            <button type="button" className={plain} onClick={onClose}>Close</button>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
