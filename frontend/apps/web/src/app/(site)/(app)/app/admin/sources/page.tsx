'use client';

import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ExternalLink, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type Region = api.admin.AroundSourceRegion;
type Source = api.admin.AroundSource;
type Kind = { id: string; label: string };

const KEEP_CHOICES: { label: string; hours: number | null }[] = [
  { label: 'As its section', hours: null },
  { label: '3 days', hours: 72 },
  { label: 'A week (a weekly paper)', hours: 168 },
];

// What a feed is about when it is about one thing: Around you's topics, as its chips name them
// (backend/services/aroundYou/topics.js). A feed about one thing shows in that topic's list and stays off the first
// page's Headlines.
const TOPIC_CHOICES: { id: string; label: string }[] = [
  { id: '', label: 'General news' },
  { id: 'kids', label: 'Kids & schools' },
  { id: 'sports', label: 'Sports' },
  { id: 'government', label: 'Government' },
  { id: 'business', label: 'Business' },
  { id: 'safety', label: 'Roads & safety' },
];
const topicLabel = (topic: string | null | undefined) => (
  topic ? TOPIC_CHOICES.find((choice) => choice.id === topic)?.label ?? topic : null);

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const statusOf = (err: unknown) => {
  const e = err as { statusCode?: number; status?: number } | null;
  return e?.statusCode ?? e?.status ?? null;
};
const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('en-US'));
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';

/** "20 items · 12 in the last 7 days · 3 of 20 name Leavenworth or Chelan County" */
function numbersLine(source: Source) {
  const n = source.note;
  if (!n || n.items === null) return null;
  const calendar = n.format === 'ical';
  const parts = [`${num(n.items)} ${calendar ? 'events' : 'items'}`];
  if (n.recent_7d !== null) parts.push(calendar ? `${num(n.recent_7d)} in the next 7 days` : `${num(n.recent_7d)} in the last 7 days`);
  else if (!calendar) parts.push('no dates');
  // The content fetcher keeps a story for 48 hours after it was published.
  if (!calendar && n.recent_2d !== null && n.recent_2d !== undefined) parts.push(`${num(n.recent_2d)} in the last 2 days`);
  if (n.names_place !== null && n.place_words) {
    parts.push(`${num(n.names_place)} of ${num(calendar ? n.recent_7d : n.items)} name ${n.place_words}`);
  }
  return parts.join(' · ');
}

function subscriptionLine(source: Source) {
  const s = source.note?.subscription;
  if (!s) return null;
  if (s.asked === true) return `Asks for a subscription: ${s.sign}`;
  if (s.asked === false) return 'No sign of a subscription on a story page';
  return `Subscription not checked: ${s.sign}`;
}

/** The model's own line about a source, marked as the model's so it is not read as one of the server's checks. */
function whyLine(source: Source) {
  const why = source.note?.why;
  if (!why) return null;
  return source.proposed_by === 'finder' && source.note?.kind !== 'state_outlet' ? `Claude's note: ${why}` : why;
}

const RIGHTS: Record<string, string> = {
  civic_full: 'Public record',
  open_license: 'Open licence',
  commercial_brief: 'Brief only',
  partner_full: 'Partner',
};

/** "Health 80 · 1 failed read · last item Dec 1, 9:15 AM" */
function healthLine(source: Source) {
  if (source.health_score === null || source.health_score === undefined) return null;
  const parts = [`Health ${source.health_score}`];
  if (source.consecutive_failures) parts.push(`${source.consecutive_failures} failed ${source.consecutive_failures === 1 ? 'read' : 'reads'} in a row`);
  if (source.last_item_at) parts.push(`last item ${when(source.last_item_at)}`);
  if (source.note?.health?.checked_at) parts.push(`read ${when(source.note.health.checked_at)}`);
  if (source.user_flag_count) parts.push(`${source.user_flag_count} reader ${source.user_flag_count === 1 ? 'report' : 'reports'}`);
  return parts.join(' · ');
}

// The rules that turn a source on (Tier A), in words.
const RULES: Record<string, string> = {
  government_site: 'a government\u2019s own site',
  state_outlet: 'the state capitol outlet',
  nonprofit_news: 'a statewide newsroom',
  pilot_list: 'the Clark County and Portland pilot list',
  federal_recalls: 'federal recalls (public record)',
  gdelt: 'the GDELT backstop for the metro',
};

/** Why a source is on (or waits): "Tier A · government site", "Tier B · passed every check and Claude's screen". */
function tierLine(source: Source) {
  const note = source.note;
  // A person's decision outranks the check's tier.
  if (!source.auto_approved && source.review_state === 'approved' && note?.reviewed_at) return `Approved by a reviewer ${when(note.reviewed_at)}`;
  if (note?.tier === 'A') {
    const rule = note.gates?.rule || '';
    const why = RULES[rule] || (rule.startsWith('directory:') ? `listed in ${rule.slice('directory:'.length)}` : 'a rule');
    return `Tier A · turned on by rule: ${why}`;
  }
  if (note?.tier === 'B') return 'Tier B · turned on: passed every check and Claude\u2019s screen';
  if (note?.tier === 'C') return `Tier C · waits for review${note.tier_reason ? `: ${note.tier_reason}` : ''}`;
  if (source.auto_approved) return 'Turned on by rule';
  return null;
}

function kindLabel(kinds: Kind[], id: string | null | undefined) {
  return kinds.find((k) => k.id === id)?.label || 'Source';
}

function SourceLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-xs text-violet-700 dark:text-violet-300 break-all hover:underline">
      {url}
      <ExternalLink className="w-3 h-3 shrink-0" />
    </a>
  );
}

function Proposal({ source, kinds, onDone }: { source: Source; kinds: Kind[]; onDone: () => void }) {
  const asked = source.note?.subscription?.asked === true;
  const [access, setAccess] = useState<'free' | 'subscription'>(asked ? 'subscription' : 'free');
  const [keep, setKeep] = useState<number | null>(null);
  const [topic, setTopic] = useState<string>('');
  const [name, setName] = useState(source.display_name);
  const [busy, setBusy] = useState(false);
  const numbers = numbersLine(source);
  const subscription = subscriptionLine(source);

  const act = async (approve: boolean) => {
    setBusy(true);
    try {
      if (approve) {
        await api.admin.approveAroundSource(source.id, {
          access, keep_hours: keep, display_name: name.trim() || null, topic: topic || null,
        });
        toast.success(`${name.trim() || source.display_name} approved: it is read from the next run`);
      } else {
        await api.admin.rejectAroundSource(source.id);
        toast.success(`${source.display_name} rejected`);
      }
      onDone();
    } catch (err) {
      toast.error(errorText(err, approve ? 'Could not approve' : 'Could not reject'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-lg border border-app-border p-3 space-y-2" data-testid={`admin-sources-proposal.${source.source_id}`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-semibold text-app-text">{source.display_name}</span>
        <span className="text-xs text-app-text-muted">
          {kindLabel(kinds, source.note?.kind)} · {source.source_type === 'ical' ? 'calendar' : 'feed'} · {source.proposed_by === 'hand' ? 'added by hand' : 'found by the finder'}
        </span>
      </div>
      <SourceLink url={source.url} />
      {whyLine(source) && <p className="text-sm text-app-text-secondary">{whyLine(source)}</p>}
      {tierLine(source) && <p className="text-xs text-app-text-secondary" data-testid="admin-sources-tier">{tierLine(source)}</p>}
      {numbers && <p className="text-sm text-app-text" data-testid="admin-sources-numbers">{numbers}</p>}
      {subscription && <p className="text-xs text-app-text-secondary">{subscription}</p>}
      {!!source.note?.samples?.length && (
        <ul className="text-xs text-app-text-secondary list-disc pl-5 space-y-0.5">
          {source.note.samples.map((sample, i) => <li key={i}>{sample}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2 pt-1">
        <label className="text-xs text-app-text-muted flex flex-col gap-1">
          Name on cards
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80}
            className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text w-56" />
        </label>
        <label className="text-xs text-app-text-muted flex flex-col gap-1">
          Access
          <select value={access} onChange={(e) => setAccess(e.target.value as 'free' | 'subscription')}
            className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text">
            <option value="free">Free</option>
            <option value="subscription">Subscription</option>
          </select>
        </label>
        <label className="text-xs text-app-text-muted flex flex-col gap-1">
          Stories stay
          <select value={keep === null ? '' : String(keep)} onChange={(e) => setKeep(e.target.value ? Number(e.target.value) : null)}
            className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text">
            {KEEP_CHOICES.map((c) => <option key={c.label} value={c.hours === null ? '' : String(c.hours)}>{c.label}</option>)}
          </select>
        </label>
        {source.source_type === 'rss' && (
          <label className="text-xs text-app-text-muted flex flex-col gap-1">
            About
            <select value={topic} onChange={(e) => setTopic(e.target.value)} data-testid="admin-sources-topic"
              title="A feed about one thing shows in that topic's list and stays off the first page's Headlines"
              className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text">
              {TOPIC_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
        <button type="button" disabled={busy} onClick={() => act(true)}
          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition">
          Approve
        </button>
        <button type="button" disabled={busy} onClick={() => act(false)}
          className="px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50 transition">
          Reject
        </button>
      </div>
    </li>
  );
}

/** A source the health monitor paused or readers' reports quarantined: resume it (approve) or turn it off for good. */
function Attention({ source, onDone }: { source: Source; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const health = source.note?.health;
  const why = source.review_state === 'quarantined'
    ? `Quarantined: ${health?.quarantine_reason || `${num(source.user_flag_count)} reader reports`}`
    : `Paused: ${health?.paused_reason || 'by the health monitor'}`;
  const act = async (resume: boolean) => {
    setBusy(true);
    try {
      if (resume) {
        await api.admin.approveAroundSource(source.id, { access: source.access || 'free', keep_hours: source.keep_hours, topic: source.topic ?? null });
        toast.success(`${source.display_name} is read again from the next run`);
      } else {
        await api.admin.rejectAroundSource(source.id);
        toast.success(`${source.display_name} turned off`);
      }
      onDone();
    } catch (err) {
      toast.error(errorText(err, resume ? 'Could not resume' : 'Could not turn it off'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded-lg border border-amber-300 dark:border-amber-700 p-3 space-y-1" data-testid={`admin-sources-attention.${source.source_id}`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold text-app-text">{source.display_name}</span>
        <span className="text-xs text-amber-800 dark:text-amber-200">{why}</span>
      </div>
      <SourceLink url={source.url} />
      {healthLine(source) && <p className="text-xs text-app-text-secondary">{healthLine(source)}</p>}
      {health?.error && <p className="text-xs text-app-text-secondary">Last read: {health.error}</p>}
      <div className="flex gap-2 pt-1">
        <button type="button" disabled={busy} onClick={() => act(true)}
          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition">
          Resume
        </button>
        <button type="button" disabled={busy} onClick={() => act(false)}
          className="px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50 transition">
          Turn off
        </button>
      </div>
    </li>
  );
}

/** One source that is read: its access, rights, topic and health, with a way to turn off one a rule turned on. */
function ReadRow({ source, onDone }: { source: Source; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const off = async () => {
    setBusy(true);
    try {
      await api.admin.rejectAroundSource(source.id);
      toast.success(`${source.display_name} turned off`);
      onDone();
    } catch (err) {
      toast.error(errorText(err, 'Could not turn it off'));
    } finally {
      setBusy(false);
    }
  };
  const details = [source.access, source.rights_tier ? RIGHTS[source.rights_tier] : null, source.keep_hours ? `stays ${source.keep_hours} h` : null,
    topicLabel(source.topic)].filter(Boolean).join(' · ');
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5" data-testid={`admin-sources-read.${source.source_id}`}>
      <span className="text-app-text">{source.display_name}</span>
      {details && <span className="text-xs text-app-text-muted">{details}</span>}
      <SourceLink url={source.url} />
      {(tierLine(source) || healthLine(source)) && (
        <span className="basis-full text-xs text-app-text-secondary">{[tierLine(source), healthLine(source)].filter(Boolean).join(' · ')}</span>
      )}
      {source.auto_approved && (
        <button type="button" disabled={busy} onClick={off} className="text-xs text-red-700 dark:text-red-300 hover:underline disabled:opacity-50">
          Turn off
        </button>
      )}
    </li>
  );
}

function AddByHand({ region, kinds, onDone }: { region: Region; kinds: Kind[]; onDone: () => void }) {
  const [kind, setKind] = useState(kinds.find((k) => k.id === 'chamber_calendar')?.id || kinds[0]?.id || '');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) return;
    setBusy(true);
    try {
      const answer = await api.admin.addAroundSource(region.region, { kind, name: name.trim(), url: url.trim() });
      if (answer.outcome === 'proposed') toast.success('It reads: proposed below for review');
      else if (answer.outcome === 'known') toast.success('This address is already here');
      else toast.error(`Not proposed: ${answer.result.reason || answer.result.status}`);
      if (answer.outcome === 'proposed') {
        setName('');
        setUrl('');
      }
      onDone();
    } catch (err) {
      toast.error(errorText(err, 'Could not test the address'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2" data-testid={`admin-sources-add.${region.region}`}>
      <label className="text-xs text-app-text-muted flex flex-col gap-1">
        Kind
        <select value={kind} onChange={(e) => setKind(e.target.value)}
          className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text">
          {kinds.filter((k) => k.id !== 'state_outlet').map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
      </label>
      <label className="text-xs text-app-text-muted flex flex-col gap-1">
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Leavenworth Chamber"
          className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text w-48" />
      </label>
      <label className="text-xs text-app-text-muted flex flex-col gap-1 flex-1 min-w-[14rem]">
        Feed or calendar address (https)
        <input value={url} onChange={(e) => setUrl(e.target.value)} maxLength={2048} placeholder="https://"
          className="px-2 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text" />
      </label>
      <button type="submit" disabled={busy || !name.trim() || !url.trim()}
        className="px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50 transition">
        {busy ? 'Testing…' : 'Test and propose'}
      </button>
    </form>
  );
}

function RunLine({ region }: { region: Region }) {
  const run = region.run;
  if (!run) return <span>Checked {when(region.sources_checked_at)}</span>;
  if (run.state === 'running') return <span className="text-violet-700 dark:text-violet-300">Looking for sources since {when(run.started_at)}…</span>;
  if (run.state === 'failed') return <span className="text-red-600">The last run failed: {run.error}</span>;
  const s = run.summary;
  const claude = s?.claude;
  const claudeText = !claude ? '' : claude.outcome === 'off'
    ? ' · Claude search is off (AROUND_YOU_SOURCE_FINDER)'
    : ` · Claude ${claude.outcome}: ${num(claude.candidates ?? 0)} found, ${num(claude.searches ?? 0)} searches, ${num(claude.input ?? 0)} in / ${num(claude.output ?? 0)} out tokens`;
  const screen = s?.screen;
  const screenText = screen && screen.screened ? ` · screen ${screen.outcome} for ${num(screen.screened)}` : '';
  return (
    <span>
      Last run {when(run.finished_at)}: {num(s?.approved ?? 0)} turned on, {num(s?.proposed)} proposed, {num(s?.noted)} noted, {num(s?.known)} already here{claudeText}{screenText}
      {s?.retry ? ' · the feeds job will try this place again' : ''}
    </span>
  );
}

/** What civic discovery found on the county's government sites (feeds/civicPlus.js keeps it on one record row). */
function CivicLine({ region }: { region: Region }) {
  const record = region.sources.find((s) => s.source_type === 'civic_plus');
  const note = record?.note as unknown as {
    checked_at?: string;
    governments?: { url: string; read: string; civicplus?: boolean }[];
    on?: { name: string; url: string }[];
    noted?: { name: string; reason: string }[];
    legistar?: string[];
  } | null;
  if (!note?.checked_at) return null;
  return (
    <details className="text-xs text-app-text-secondary" data-testid={`admin-sources-civic.${region.region}`}>
      <summary className="cursor-pointer">
        Government sites checked {when(note.checked_at)}: {num(note.governments?.length ?? 0)} sites, {num(note.on?.length ?? 0)} turned on
        {note.legistar?.length ? `, meetings from ${note.legistar.join(', ')}` : ''}, {num(note.noted?.length ?? 0)} noted
      </summary>
      <ul className="mt-1 pl-5 list-disc space-y-0.5">
        {(note.governments || []).map((g) => (
          <li key={g.url}>{g.url} · {g.read === 'ok' ? (g.civicplus ? 'read (CivicPlus)' : 'read') : g.read}</li>
        ))}
        {(note.noted || []).map((n, i) => <li key={`n${i}`}>{n.name}: {n.reason}</li>)}
      </ul>
    </details>
  );
}

// "1 paused", "2 quarantined", "1 paused · 1 quarantined": what the health monitor and readers turned off.
function attentionLabel(sources: { review_state: string | null }[]) {
  const paused = sources.filter((s) => s.review_state === 'paused').length;
  const quarantined = sources.filter((s) => s.review_state === 'quarantined').length;
  return [paused ? `${paused} paused` : null, quarantined ? `${quarantined} quarantined` : null].filter(Boolean).join(' · ');
}

function RegionCard({ region, kinds, onChanged }: { region: Region; kinds: Kind[]; onChanged: () => void }) {
  const [starting, setStarting] = useState(false);
  const proposals = region.sources.filter((s) => s.review_state === 'proposed');
  const attention = region.sources.filter((s) => s.review_state === 'paused' || s.review_state === 'quarantined');
  const byRule = region.sources.filter((s) => s.auto_approved && s.active);
  const approved = region.sources.filter((s) => s.review_state === 'approved' && !byRule.includes(s));
  const noted = region.sources.filter((s) => s.review_state === 'rejected' && s.note && s.note.status !== 'proposed' && !s.note.reviewed_at);
  const rejected = region.sources.filter((s) => s.review_state === 'rejected' && !noted.includes(s));
  const reading = region.sources.filter((s) => !s.proposed_by && s.active && !byRule.includes(s) && s.review_state !== 'approved');
  const tier = region.geo_tier ? TIER_LABELS[region.geo_tier] : null;
  const running = region.run?.state === 'running';

  const find = async () => {
    setStarting(true);
    try {
      const answer = await api.admin.findAroundSources(region.region);
      toast.success(answer.finder_on ? 'Looking for sources: this takes a minute or two' : 'Checking the state outlet only: Claude search is off');
      onChanged();
    } catch (err) {
      toast.error(errorText(err, 'Could not start the finder'));
    } finally {
      setStarting(false);
    }
  };

  return (
    <details open={proposals.length + attention.length > 0 || running} className="rounded-xl border border-app-border bg-app-surface" data-testid={`admin-sources-region.${region.region}`}>
      <summary className="cursor-pointer list-none p-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-base font-semibold text-app-text">{region.display_name || region.region}</span>
        <span className="text-xs text-app-text-muted">
          {[tier, region.geo_tier === 'county' || !region.geo_tier ? [region.county_name, region.state].filter(Boolean).join(', ') || 'county not known yet' : region.state]
            .filter(Boolean).join(' · ')} · {region.provisioned_by}
        </span>
        {proposals.length > 0 && (
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200">
            {proposals.length} to review
          </span>
        )}
        {attention.length > 0 && (
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
            {attentionLabel(attention)}
          </span>
        )}
      </summary>
      <div className="px-4 pb-4 space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-xs text-app-text-secondary">
          {/* A whole state reads its capitol outlet by rule; the finder looks for a county's or a metro's own. */}
          {region.geo_tier !== 'state' && (
            <button type="button" onClick={find} disabled={starting || running}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50 transition">
              <Search className="w-4 h-4" /> Find sources
            </button>
          )}
          <RunLine region={region} />
        </div>
        <CivicLine region={region} />

        {proposals.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-app-text mb-2">To review</h3>
            <ul className="space-y-2">{proposals.map((s) => <Proposal key={s.id} source={s} kinds={kinds} onDone={onChanged} />)}</ul>
          </section>
        )}

        {attention.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-app-text mb-2">Paused or quarantined</h3>
            <ul className="space-y-2">{attention.map((s) => <Attention key={s.id} source={s} onDone={onChanged} />)}</ul>
          </section>
        )}

        {byRule.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-app-text mb-1">Turned on by rule</h3>
            <ul className="space-y-1.5 text-sm">{byRule.map((s) => <ReadRow key={s.id} source={s} onDone={onChanged} />)}</ul>
          </section>
        )}

        {approved.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-app-text mb-1">Approved</h3>
            <ul className="space-y-1.5 text-sm">{approved.map((s) => <ReadRow key={s.id} source={s} onDone={onChanged} />)}</ul>
          </section>
        )}

        {reading.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-app-text mb-1">Already read (set up by hand)</h3>
            <ul className="space-y-1.5 text-sm">{reading.map((s) => <ReadRow key={s.id} source={s} onDone={onChanged} />)}</ul>
          </section>
        )}

        {noted.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-app-text">Checked, not proposed ({noted.length})</summary>
            <ul className="mt-2 space-y-2 text-sm">
              {noted.map((s) => (
                <li key={s.id}>
                  <span className="text-app-text">{s.display_name}</span>
                  <span className="text-xs text-app-text-muted"> · {s.note?.reason || s.note?.status}</span>
                  <div><SourceLink url={s.url} /></div>
                  {whyLine(s) && <p className="text-xs text-app-text-secondary">{whyLine(s)}</p>}
                </li>
              ))}
            </ul>
          </details>
        )}

        {rejected.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-app-text">Rejected ({rejected.length})</summary>
            <ul className="mt-2 space-y-1 text-sm">
              {rejected.map((s) => (
                <li key={s.id} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-app-text">{s.display_name}</span>
                  <SourceLink url={s.url} />
                </li>
              ))}
            </ul>
          </details>
        )}

        <section>
          <h3 className="text-sm font-semibold text-app-text mb-2">Add by hand</h3>
          <AddByHand region={region} kinds={kinds} onDone={onChanged} />
        </section>
      </div>
    </details>
  );
}

const TIER_LABELS: Record<string, string> = { place: 'Place', county: 'County', metro: 'Metro', state: 'State' };
const VIEWS: { id: string; label: string }[] = [
  { id: 'review', label: 'Needs review' },
  { id: 'all', label: 'All' },
  { id: 'county', label: 'Counties' },
  { id: 'metro', label: 'Metros' },
  { id: 'state', label: 'States' },
];
const needsReview = (r: Region) => r.sources.some((s) => s.review_state === 'proposed' || s.review_state === 'paused' || s.review_state === 'quarantined');

// Around you's sources for every place, in four tiers: what a rule turned on, what waits for a person (the finder's
// proposals with the server's own numbers, sources the health monitor paused or readers' reports quarantined), and
// what is read. Nothing a person must review shows on Around you until it is approved.
export default function AdminSourcesPage() {
  const router = useRouter();
  const [data, setData] = useState<{ finder_on: boolean; runs_per_day?: number; kinds: Kind[]; regions: Region[] } | null>(null);
  const [view, setView] = useState('review');
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [off, setOff] = useState(false);
  const [filter, setFilter] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.admin.getAroundSources());
    } catch (err) {
      const status = statusOf(err);
      if (status === 403) setDenied(true);
      else if (status === 404) setOff(true);
      else toast.error(errorText(err, 'Failed to load sources'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // While a run is going, read again every few seconds.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (data?.regions.some((r) => r.run?.state === 'running')) timer.current = setTimeout(load, 5000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [data, load]);

  const words = filter.trim().toLowerCase();
  const regions = (data?.regions || [])
    .filter((r) => (view === 'all' ? true : view === 'review' ? needsReview(r) : (r.geo_tier || 'county') === view))
    .filter((r) => !words || [r.display_name, r.region, r.county_name, r.state, r.geo_key].some((v) => v?.toLowerCase().includes(words)));
  const waiting = (data?.regions || []).reduce((n, r) => n + r.sources.filter((s) => s.review_state === 'proposed').length, 0);
  const paused = (data?.regions || []).reduce((n, r) => n + r.sources.filter((s) => s.review_state === 'paused' || s.review_state === 'quarantined').length, 0);

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border bg-app-surface">
        <button onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Back"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text flex-1">Sources</h1>
        {!denied && !off && (
          <button onClick={() => load()} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Refresh">
            <RefreshCw className={`w-4.5 h-4.5 text-app-text-secondary ${loading ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      <div className="max-w-5xl mx-auto p-4 space-y-4">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-sources-denied">
            <ShieldAlert className="w-14 h-14 text-app-text-muted mb-4" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="text-sm text-app-text-secondary mt-1">You do not have admin access.</p>
            <Link href="/app" className="mt-4 px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">
              Back to Pantopus
            </Link>
          </div>
        ) : off ? (
          <div className="py-24 text-center" data-testid="admin-sources-off">
            <p className="text-lg font-semibold text-app-text">Around you is off on this server</p>
            <p className="text-sm text-app-text-secondary mt-1">Sources are reviewed here once AROUND_YOU is on.</p>
          </div>
        ) : loading && !data ? (
          <div className="flex items-center justify-center py-16"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
        ) : data ? (
          <>
            <p className="text-sm text-app-text-secondary">
              Around you reads every place in four tiers: its county, its metro and its state (and a city with sources
              of its own). Every state&rsquo;s capitol outlet and every government&rsquo;s own site is turned on by rule
              (Tier A), unless its own terms forbid it. When the first person sets a place in a new county, the finder asks Claude, with web search,
              for the county&rsquo;s own sources; the server reads each address itself, and an outlet with 3+ items in
              two weeks, mostly about the place, free to read and passed by Claude&rsquo;s short screen is turned on
              (Tier B). Everything else waits here (Tier C). A source that keeps failing or goes 30 days without a new
              item is paused, and one that readers report as not local or low quality is quarantined, until you resume it.
              {!data.finder_on && ' Claude search is off on this server (AROUND_YOU_SOURCE_FINDER): Find sources checks the state outlet only.'}
              {data.finder_on && data.runs_per_day ? ` The feeds job hands the finder up to ${data.runs_per_day} new places a day.` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="Which places">
                {VIEWS.map((v) => (
                  <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)}
                    data-testid={`admin-sources-view.${v.id}`}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${view === v.id
                      ? 'bg-violet-600 border-violet-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                    {v.label}
                  </button>
                ))}
              </div>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a place"
                className="px-3 py-1.5 rounded-lg border border-app-border bg-app-surface text-sm text-app-text w-64" />
              <span className="text-xs text-app-text-muted">{regions.length} places · {waiting} proposals · {paused} paused or quarantined</span>
            </div>
            {regions.length === 0 && (
              <p className="text-sm text-app-text-secondary py-8 text-center" data-testid="admin-sources-empty">
                {view === 'review' ? 'Nothing waits for review.' : 'No places here.'}
              </p>
            )}
            <div className="space-y-3">
              {regions.map((r) => <RegionCard key={r.region} region={r} kinds={data.kinds} onChanged={load} />)}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
