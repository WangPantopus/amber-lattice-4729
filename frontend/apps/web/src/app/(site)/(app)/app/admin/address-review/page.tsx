'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle, ChevronRight, Download, MapPin, RefreshCw, ShieldAlert, User, X } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import ModalShell from '@/components/ui/ModalShell';
import { toast } from '@/components/ui/toast-store';
import {
  accessNow, addressLine, decidedAs, decisions, formatDate, headline, holdNow, kindLabel, lifting, personName, placeLine,
  proofLine, roleName, sheetOf, stillLivesHere, story, warning, type Decision,
} from '@/components/homes/addressReviewWording';

type Case = api.admin.AddressReviewCase;
type Detail = api.admin.AddressReviewCaseDetail;
type Group = api.admin.AddressReviewGroup;

const PATH = '/app/admin/address-review';
const PAGE = 50;
const TABS: { key: Group; label: string; about: string; empty: string }[] = [
  { key: 'people', label: 'People', about: 'Someone’s place in a home waits on these.', empty: 'Nobody is waiting on a decision.' },
  { key: 'records', label: 'Addresses and records', about: 'These only record what you find. Nobody’s access changes.', empty: 'No addresses or records to look at.' },
  { key: 'blocked', label: 'Blocked', about: 'An admin said these look wrong. Each block stays until someone lifts it here.', empty: 'Nobody is blocked.' },
];
const MAY_REMOVE = new Set(['moved_out_report', 'removal_vote']);
const statusOf = (err: any) => err?.statusCode ?? err?.status;

const Spinner = () => <div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" role="status" aria-label="Loading" />;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">{title}</h3>
      {children}
    </section>
  );
}

function KindTag({ item }: { item: Case }) {
  return (
    <span className={`text-[11px] font-bold px-2 py-1 rounded-md ${MAY_REMOVE.has(item.trigger || '')
      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200' : 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-200'}`}>
      {kindLabel(item)}
    </span>
  );
}

function PersonCard({ person, label, children }: { person: api.admin.AddressReviewPerson | null; label: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 bg-app-surface border border-app-border rounded-xl p-4">
      <div className="w-10 h-10 rounded-full bg-app-surface-sunken flex items-center justify-center flex-shrink-0"><User className="w-5 h-5 text-app-text-muted" aria-hidden /></div>
      <div className="min-w-0">
        <p className="text-[11px] text-app-text-secondary font-semibold">{label}</p>
        <p className="text-sm font-semibold text-app-text break-words">{personName(person, 'This account is gone')}</p>
        {person?.email ? <p className="text-xs text-app-text-secondary break-all">{person.email}</p> : null}
        {person?.created_at ? <p className="text-xs text-app-text-secondary mt-0.5">Account created {formatDate(person.created_at)}</p> : null}
        {children}
      </div>
    </div>
  );
}

/** The sheet as it was sent: what the release step reads (scripts/property-index/build-floor-plans.cjs). */
function saveSheet(item: Case) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(sheetOf(item)?.sheet ?? {}, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `floor-plan-sheet-${item.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function OwnHomeNote({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl dark:bg-amber-950/30 dark:border-amber-800" data-testid="address-review-own-home">
      <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" aria-hidden />
      <p className="text-sm text-amber-800 dark:text-amber-200">{text}</p>
    </div>
  );
}

function CaseDetail({ item, onDecide }: { item: Detail; onDecide: (decision: Decision) => void }) {
  const open = !item.hold_kept && (item.status === 'open' || item.status === 'in_review');
  const lift = item.hold_kept ? lifting(item) : null;
  const hold = open ? null : holdNow(item);
  const blocked = open ? warning(item) : null;
  // The server sends the household only with a case that decides something for a person.
  const access = item.household && item.person ? accessNow(item) : null;
  return (
    <div className="flex-1 overflow-y-auto p-5 lg:pb-24 space-y-5" data-testid="address-review-case">
      <div className="space-y-2">
        <KindTag item={item} />
        <p className="text-base font-semibold text-app-text">{headline(item)}</p>
      </div>

      <Section title={item.home ? 'Home' : 'Address'}>
        <div className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4">
          <MapPin className="w-5 h-5 text-violet-600 flex-shrink-0" aria-hidden />
          <div className="min-w-0">
            {item.home?.name ? <p className="text-sm font-semibold text-app-text break-words">{item.home.name}</p> : null}
            <p className={item.home?.name ? 'text-xs text-app-text-secondary' : 'text-sm font-semibold text-app-text'}>{placeLine(item)}</p>
          </div>
        </div>
      </Section>

      <Section title="What happened">
        <ol className="bg-app-surface border border-app-border rounded-xl divide-y divide-app-border">
          {story(item).map((entry, index) => (
            <li key={index} className="p-4">
              <p className="text-sm font-semibold text-app-text break-words">{entry.title}</p>
              {entry.quote ? <blockquote className="mt-1.5 pl-3 border-l-2 border-violet-400 text-sm text-app-text whitespace-pre-wrap break-words">{entry.quote}</blockquote> : null}
              {entry.detail ? <p className="mt-1 text-xs text-app-text-secondary break-words">{entry.detail}</p> : null}
              {entry.at ? <p className="mt-1 text-xs text-app-text-secondary">{formatDate(entry.at)}</p> : null}
            </li>
          ))}
        </ol>
        {sheetOf(item) ? (
          <button type="button" onClick={() => saveSheet(item)} className="mt-2 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border border-app-border rounded-lg text-app-text hover:bg-app-hover transition">
            <Download className="w-4 h-4" aria-hidden /> Save the sheet
          </button>
        ) : null}
      </Section>

      {item.person ? (
        <Section title="People">
          <div className="space-y-2">
            <PersonCard person={item.person} label={['record_problem', 'floor_plan_sheet'].includes(item.trigger || '') ? 'Sent by' : 'About'}>
              {access ? <p className="mt-1.5 text-xs text-app-text">{access.text}</p> : null}
              {access?.on ? <p className="text-xs text-app-text-secondary">{proofLine(item.membership?.verification_source, item.membership?.verified_at)}.</p> : null}
            </PersonCard>
            {item.reporter ? (
              <PersonCard person={item.reporter} label="Reported by">
                <p className="mt-1.5 text-xs text-app-text">{personName(item.person)} and the household are never shown who reported this.</p>
              </PersonCard>
            ) : null}
          </div>
        </Section>
      ) : null}

      {item.household ? (
        <Section title="In this home now">
          {item.household.length ? (
            <ul className="bg-app-surface border border-app-border rounded-xl divide-y divide-app-border">
              {item.household.map((member) => (
                <li key={member.id} className="px-4 py-3">
                  <p className="text-sm font-semibold text-app-text break-words">
                    {personName(member)}
                    <span className="font-normal text-app-text-secondary"> · {member.owner ? 'Owner' : roleName(member.role)}{member.id === item.person?.id ? ' · this case is about them' : ''}</span>
                  </p>
                  {member.verified_by ? <p className="text-xs text-app-text-secondary">{proofLine(member.verified_by)}</p> : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-app-text-secondary">Nobody else is verified here.</p>}
        </Section>
      ) : null}

      {!open ? (
        <Section title="Decision">
          <div className="bg-app-surface border border-app-border rounded-xl p-4" data-testid="address-review-decided">
            <p className="text-sm font-semibold text-app-text">{decidedAs(item)}</p>
            <p className="mt-1 text-xs text-app-text-secondary">Decided by {personName(item.resolver, 'an admin')} on {formatDate(item.resolved_at)}</p>
            {item.resolution_note ? <p className="mt-2 text-sm text-app-text whitespace-pre-wrap break-words">{item.resolution_note}</p> : null}
            {hold ? <p className="mt-2 text-sm text-app-text break-words">{hold}</p> : null}
            {item.hold_lifted ? (
              <div className="mt-3 pt-3 border-t border-app-border">
                <p className="text-sm font-semibold text-app-text">The block was lifted</p>
                <p className="mt-1 text-xs text-app-text-secondary">By {personName(item.hold_lifted.by, 'an admin')} on {formatDate(item.hold_lifted.at)}</p>
                {item.hold_lifted.note ? <p className="mt-2 text-sm text-app-text whitespace-pre-wrap break-words">{item.hold_lifted.note}</p> : null}
              </div>
            ) : null}
          </div>
          {lift && !item.can_decide ? <div className="mt-2"><OwnHomeNote text="This block is about your own home, so you can’t lift it. Another Pantopus admin has to." /></div> : lift ? (
            <div className="mt-2 bg-app-surface border border-app-border rounded-xl p-4">
              <p id="effect-lift" className="text-sm text-app-text break-words">{lift.effect}</p>
              <button type="button" onClick={() => onDecide(lift)} aria-describedby="effect-lift"
                className="mt-3 w-full py-2.5 px-4 text-sm font-semibold rounded-xl border border-app-border text-app-text hover:bg-app-hover transition">{lift.label}</button>
            </div>
          ) : null}
        </Section>
      ) : !item.can_decide ? (
        <Section title="Your decision">
          <OwnHomeNote text="This case is about your own home, so you can’t decide it. Another Pantopus admin has to." />
        </Section>
      ) : (
        <Section title="Your decision">
          {blocked ? (
            <div className="mb-2 flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl dark:bg-amber-950/30 dark:border-amber-800">
              <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" aria-hidden />
              <p className="text-sm text-amber-800 dark:text-amber-200">{blocked}</p>
            </div>
          ) : null}
          <div className="space-y-2">
            {decisions(item).map((decision) => (
              <div key={decision.outcome} className="bg-app-surface border border-app-border rounded-xl p-4">
                <p id={`effect-${decision.outcome}`} className="text-sm text-app-text break-words">{decision.effect}</p>
                <button type="button" onClick={() => onDecide(decision)} aria-describedby={`effect-${decision.outcome}`}
                  disabled={decision.outcome === 'approved' && !!blocked}
                  className={`mt-3 w-full py-2.5 px-4 text-sm font-semibold rounded-xl transition disabled:opacity-50 disabled:cursor-not-allowed ${
                    decision.removes ? 'border-2 border-red-300 bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300'
                      : decision.outcome === 'approved' ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border border-app-border text-app-text hover:bg-app-hover'
                  }`}>
                  {decision.label}
                </button>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

/**
 * The address review queue (/api/admin/address-review): people a household turned down who proved the address, reports
 * that someone moved out, contested household votes, the address and record checks, and the holds an admin kept. The open
 * case is ?case=<id>, so the alert email links to it and Back on a phone returns to the list.
 */
function AddressReview() {
  const router = useRouter();
  const openId = useSearchParams().get('case');
  const [group, setGroup] = useState<Group>('people');
  const [cases, setCases] = useState<Case[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Partial<Record<Group, number>>>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // Opened from the alert email's link, "back" could leave the app, so a non-admin sees a message here.
  const [denied, setDenied] = useState(false);

  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState('');
  const listRequest = useRef(0);
  const detailRequest = useRef(0);

  useEffect(() => { if (!getAuthToken()) router.push(`/login?redirectTo=${encodeURIComponent(PATH + window.location.search)}`); }, [router]);

  const loadList = useCallback(async (offset = 0) => {
    const request = ++listRequest.current;
    try {
      const result = await api.admin.getAddressReviewQueue({ group, limit: PAGE, offset });
      if (request !== listRequest.current) return;
      setCases((shown) => (offset ? [...shown, ...result.cases.filter((c) => !shown.some((s) => s.id === c.id))] : result.cases));
      setTotal(result.total);
      setCounts(result.counts);
      setFailed(false);
    } catch (err) {
      if (request !== listRequest.current) return;
      if (statusOf(err) === 403) setDenied(true);
      else if (offset) toast.error('Couldn’t load more cases. Try again.');
      else setFailed(true);
    }
  }, [group]);

  const refresh = useCallback(() => { setLoading(true); loadList().finally(() => setLoading(false)); }, [loadList]);
  useEffect(() => { refresh(); }, [refresh]);

  const loadDetail = useCallback(async (id: string) => {
    const request = ++detailRequest.current;
    try {
      const result = await api.admin.getAddressReviewCase(id);
      if (request !== detailRequest.current) return;
      setDetail(result.case);
      setDetailError('');
    } catch (err) {
      if (request !== detailRequest.current) return;
      if (statusOf(err) === 403) { setDenied(true); return; }
      setDetail(null);
      setDetailError(statusOf(err) === 404 ? 'This case doesn’t exist.' : 'Couldn’t load this case.');
    }
  }, []);
  useEffect(() => {
    detailRequest.current++;
    setDetail(null); setDetailError(''); setDeciding(null);
    if (openId) void loadDetail(openId);
  }, [openId, loadDetail]);

  const close = () => router.replace(PATH, { scroll: false });
  const startDeciding = (decision: Decision) => { setNote(''); setRefusal(''); setDeciding(decision); };

  const decide = async () => {
    if (!detail || !deciding || saving) return;
    setSaving(true);
    setRefusal('');
    try {
      const saved = { note: note.trim() || undefined, seen: detail.updated_at };
      if (deciding.outcome === 'lift') await api.admin.liftAddressReviewHold(detail.id, saved);
      else await api.admin.resolveAddressReviewCase(detail.id, { outcome: deciding.outcome, ...saved });
      toast.success(deciding.done);
      setDeciding(null);
      close();
      await loadList();
    } catch (err: any) {
      const status = statusOf(err);
      if (status === 403 || status === 409) {
        // The case isn't as it was read: show it as it is now, with the server's reason.
        toast.error(err?.message || 'This case changed.');
        setDeciding(null);
        await Promise.all([loadDetail(detail.id), loadList()]);
      } else setRefusal(err?.message || 'Couldn’t save the decision. Nothing was changed. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const tab = TABS.find((t) => t.key === group) || TABS[0];

  const list = loading ? (
    <div className="flex items-center justify-center py-24"><Spinner /></div>
  ) : failed ? (
    <div className="py-24 text-center">
      <p className="text-sm text-app-text">Couldn’t load the queue.</p>
      <button type="button" onClick={refresh} className="mt-3 px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">Try again</button>
    </div>
  ) : cases.length === 0 ? (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <CheckCircle className="w-14 h-14 text-emerald-500 mb-4" aria-hidden />
      <p className="text-lg font-semibold text-app-text">All caught up!</p>
      <p className="text-sm text-app-text-secondary mt-1">{tab.empty}</p>
    </div>
  ) : (
    <div className="space-y-3">
      {cases.map((item) => (
        <button key={item.id} type="button" onClick={() => (openId ? router.replace : router.push)(`${PATH}?case=${item.id}`, { scroll: false })} aria-current={item.id === openId || undefined}
          className={`w-full text-left bg-app-surface border rounded-xl p-4 hover:shadow-md transition ${item.id === openId ? 'border-violet-500 shadow-md' : 'border-app-border'}`}>
          <span className="flex items-center justify-between gap-2 mb-2">
            <span className="flex flex-wrap items-center gap-1.5">
              <KindTag item={item} />
              {stillLivesHere(item) ? <span className="text-[11px] font-bold px-2 py-1 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">They answered</span> : null}
            </span>
            <span className="text-xs text-app-text-secondary flex-shrink-0">{formatTimeAgo((item.hold_kept && item.resolved_at) || item.created_at)}</span>
          </span>
          <span className="block text-sm font-semibold text-app-text break-words">{headline(item)}</span>
          <span className="flex items-center justify-between gap-2 mt-2">
            <span className="text-xs text-app-text-secondary break-words min-w-0">{placeLine(item)}</span>
            <ChevronRight className="w-4 h-4 text-app-text-muted flex-shrink-0" aria-hidden />
          </span>
        </button>
      ))}
      {cases.length < total ? (
        <button type="button" onClick={() => void loadList(cases.length)} className="w-full py-2.5 text-sm font-medium border border-app-border rounded-xl text-app-text hover:bg-app-hover transition">Show more ({total - cases.length})</button>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border bg-app-surface">
        <button type="button" aria-label="Back" onClick={() => (window.history.length > 1 ? router.back() : router.replace('/app'))} className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text flex-1">Address review</h1>
        {!denied ? (
          <>
            <Link href="/app/admin/review-claims" className="text-sm font-medium text-violet-700 dark:text-violet-300 hover:underline">Claims</Link>
            <button type="button" aria-label="Refresh" onClick={() => { refresh(); if (openId) void loadDetail(openId); }} className="p-1.5 hover:bg-app-hover rounded-lg transition">
              <RefreshCw className={`w-4.5 h-4.5 text-app-text-secondary ${loading ? 'animate-spin' : ''}`} />
            </button>
          </>
        ) : null}
      </div>

      {denied ? (
        <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="address-review-denied">
          <ShieldAlert className="w-14 h-14 text-app-text-muted mb-4" aria-hidden />
          <p className="text-lg font-semibold text-app-text">Admins only</p>
          <p className="text-sm text-app-text-secondary mt-1">You do not have admin access.</p>
          <Link href="/app" className="mt-4 px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">Back to Pantopus</Link>
        </div>
      ) : (
        <div className="flex max-w-6xl mx-auto">
          <div className={`w-full lg:w-[400px] lg:flex-shrink-0 lg:border-r lg:border-app-border p-4 pb-24 lg:overflow-y-auto lg:max-h-[calc(100vh-118px)] ${openId ? 'hidden lg:block' : ''}`}>
            <div className="flex flex-wrap gap-2 mb-2" role="tablist">
              {TABS.map(({ key, label }) => (
                <button key={key} type="button" role="tab" aria-selected={group === key} onClick={() => setGroup(key)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${group === key ? 'bg-violet-600 text-white' : 'text-app-text-secondary hover:bg-app-hover'}`}>
                  {label}{counts[key] === undefined ? '' : ` (${counts[key]})`}
                </button>
              ))}
            </div>
            <p className="text-xs text-app-text-secondary mb-3">{tab.about}</p>
            {list}
          </div>

          {openId ? (
            // A full screen on a phone and a column of this page from lg up, as on Review Claims.
            <div data-covers-shell className="fixed inset-0 z-[60] bg-app-surface lg:static lg:z-auto flex flex-col flex-1 min-w-0 overflow-hidden lg:max-h-[calc(100vh-118px)]">
              <div className="flex items-center justify-between px-5 py-3 border-b border-app-border flex-shrink-0">
                <button type="button" aria-label="Back to the list" onClick={close} className="lg:hidden p-1.5 hover:bg-app-hover rounded-lg"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
                <h2 className="text-base font-semibold text-app-text">Review case</h2>
                <button type="button" aria-label="Close" onClick={close} className="hidden lg:block p-1.5 hover:bg-app-hover rounded-lg"><X className="w-5 h-5 text-app-text-muted" /></button>
                <span className="w-8 lg:hidden" aria-hidden />
              </div>
              {detail ? <CaseDetail item={detail} onDecide={startDeciding} /> : detailError ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 p-5 text-center" role="alert">
                  <p className="text-sm text-app-text">{detailError}</p>
                  <button type="button" onClick={() => { setDetailError(''); void loadDetail(openId); }} className="px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">Try again</button>
                </div>
              ) : <div className="flex-1 flex items-center justify-center py-24"><Spinner /></div>}
            </div>
          ) : (
            <div className="hidden lg:flex flex-1 flex-col items-center justify-center p-10 text-center">
              <p className="text-base font-semibold text-app-text">Pick a case to read it</p>
              <p className="mt-1 max-w-sm text-sm text-app-text-secondary">The oldest is first. You see what each person said, their proof, and what each decision does before you make it. Nothing changes until you decide.</p>
            </div>
          )}
        </div>
      )}

      {detail && deciding ? (
        <ModalShell open onClose={() => setDeciding(null)} onCancel={() => setDeciding(null)} title={deciding.label}
          subtitle={`${kindLabel(detail)} · ${detail.home ? addressLine(detail.home) : placeLine(detail)}`}
          submitLabel={deciding.removes ? 'End their access' : 'Confirm'} submitVariant={deciding.removes ? 'destructive' : 'primary'}
          onSubmit={() => void decide()} submitting={saving}>
          <p className="text-sm text-app-text break-words">{deciding.effect}</p>
          <label className="block mt-4">
            <span className="text-xs font-semibold text-app-text-secondary">Note (optional). Kept with the case for Pantopus admins; nobody else sees it.</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} disabled={saving}
              className="mt-1 w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 resize-none" />
          </label>
          {refusal ? <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{refusal}</p> : null}
        </ModalShell>
      ) : null}
    </div>
  );
}

export default function AdminAddressReviewPage() {
  return <Suspense><AddressReview /></Suspense>;
}
