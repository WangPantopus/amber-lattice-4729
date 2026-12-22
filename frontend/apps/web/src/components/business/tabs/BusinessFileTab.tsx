'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, Check, CheckCircle2, Clock, EyeOff, Globe, Info, List, ShieldCheck } from 'lucide-react';
import {
  changeBusinessFile, checkBusinessWebsite, checkedOnText, getBusinessFile, refusalOf, responseDate, takeFromWebsite,
  type BusinessFile, type FileAction, type FileLine, type WebsiteChange, type WebsiteCheck,
} from '../claim/claimApi';
import { Notice, PrimaryButton, SecondaryButton } from '../claim/parts';

// F1 · Your business file (`business_file`): every public fact Pantopus holds about the business, with its source,
// date and the owner's answer. Confirm what's right, fix what's wrong, hide what shouldn't be on the page. Licence,
// bond and insurance lines can only be confirmed: they always say what the agency says.

type Action = FileAction;
const RESPONSE_MAX = 280;

function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const isTrustLine = (line: FileLine) => line.official && !line.can_fix && !line.can_hide && !!line.state;

export default function BusinessFileTab({ businessId }: { businessId: string }) {
  const [file, setFile] = useState<BusinessFile | null>(null);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setFile(await getBusinessFile(businessId));
    } catch (e) {
      setError(refusalOf(e).message);
    }
  }, [businessId]);

  useEffect(() => { void load(); }, [load]);

  const act = async (keys: string[], action: Action, value?: string) => {
    setBusyKey(keys[0]);
    setLineErrors((cur) => ({ ...cur, [keys[0]]: '' }));
    try {
      let next: BusinessFile | null = null;
      for (const key of keys) next = await changeBusinessFile(businessId, { key, action, ...(value != null ? { value } : {}) });
      if (next) setFile(next);
      if (action === 'fix' || action === 'respond' || action === 'unrespond') setEditing(null);
    } catch (e) {
      setLineErrors((cur) => ({ ...cur, [keys[0]]: refusalOf(e).message }));
    } finally {
      setBusyKey(null);
    }
  };

  if (error) {
    return (
      <Notice tone="warn" action={<SecondaryButton onClick={() => void load()}>Try again</SecondaryButton>}>{error}</Notice>
    );
  }
  if (!file) return <p className="text-sm text-app-secondary">Loading your business file…</p>;

  const trust = file.lines.filter(isTrustLine);
  const others = file.lines.filter((l) => !isTrustLine(l) && !(l.status === 'missing' && !['hours', 'public_phone', 'public_email', 'website', 'description'].includes(l.key)));
  const website = file.lines.find((l) => l.key === 'website' && l.status !== 'hidden')?.value;
  const cards = (trust.length ? 1 : 0) + others.length;
  const needLook = (trust.some((l) => l.status === 'found') ? 1 : 0) + others.filter((l) => l.status === 'found' || l.status === 'missing').length;

  return (
    <div className="max-w-2xl space-y-4" data-testid="business-file">
      <div>
        <h2 className="text-xl font-semibold text-app">Here is what the public record says about you</h2>
        <p className="mt-1 text-sm text-app-secondary">
          Confirm what&apos;s right, fix what&apos;s wrong, hide what you don&apos;t want on your page.
          {cards > 0 && ` ${needLook} of ${cards} ${cards === 1 ? 'line still needs' : 'lines still need'} a look.`}
        </p>
      </div>

      {trust.length > 0 && (
        <TrustCard
          lines={trust}
          busyKey={busyKey}
          errors={lineErrors}
          answering={editing && trust.some((l) => l.key === editing.key) ? editing : null}
          onAnswer={(key, value) => setEditing(value == null ? null : { key, value })}
          onAct={(keys, action, value) => void act(keys, action, value)}
        />
      )}

      {website && <WebsiteCard businessId={businessId} website={website} onSaved={load} />}

      {others.map((line) => (
        <LineCard
          key={line.key}
          line={line}
          businessId={businessId}
          busy={busyKey === line.key}
          error={lineErrors[line.key]}
          editing={editing?.key === line.key ? editing.value : null}
          onEdit={(value) => setEditing(value == null ? null : { key: line.key, value })}
          onAct={(action, value) => void act([line.key], action, value)}
        />
      ))}

      <p className="flex gap-2 text-sm text-app-secondary">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        Fixing a line changes what your page says, and it&apos;s shown as your answer. It doesn&apos;t change the state&apos;s record. Licence, bond and insurance lines always show what the state says; you can add your own answer under one.
      </p>
    </div>
  );
}

function StatusPill({ status }: { status: FileLine['status'] }) {
  const map: Record<FileLine['status'], { text: string; cls: string; icon?: ReactNode }> = {
    confirmed: { text: 'Confirmed', cls: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300', icon: <Check className="h-3 w-3" aria-hidden="true" /> },
    found: { text: 'Found', cls: 'bg-surface-muted text-app-secondary' },
    fixed: { text: 'Fixed by you', cls: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300' },
    missing: { text: 'None found', cls: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' },
    hidden: { text: 'Hidden', cls: 'bg-surface-muted text-app-secondary', icon: <EyeOff className="h-3 w-3" aria-hidden="true" /> },
  };
  const m = map[status];
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${m.cls}`} data-testid="file-line-status">{m.icon}{m.text}</span>;
}

function SourceLine({ label, date, official, suffix }: { label: string | null; date: string | null; official: boolean; suffix?: string }) {
  if (!label) return null;
  const when = checkedOnText(date);
  const Icon = official ? ShieldCheck : List;
  return (
    <div className="flex items-start gap-1.5 border-t border-app pt-2.5 text-xs text-app-secondary">
      <Icon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}{when ? ` · ${official ? 'checked' : 'read'} ${when}` : ''}{suffix ? ` · ${suffix}` : ''}</span>
    </div>
  );
}

function TrustCard({ lines, busyKey, errors, answering, onAnswer, onAct }: {
  lines: FileLine[];
  busyKey: string | null;
  errors: Record<string, string>;
  answering: { key: string; value: string } | null;
  onAnswer: (key: string, value: string | null) => void;
  onAct: (keys: string[], action: Action, value?: string) => void;
}) {
  const allConfirmed = lines.every((l) => l.status === 'confirmed');
  const confirmedAt = allConfirmed ? shortDate(lines.map((l) => l.at).filter(Boolean).sort().pop()) : null;
  const first = lines[0];
  const groupBusy = busyKey === first.key;
  return (
    <section className="space-y-3 rounded-xl border border-app bg-surface p-4" data-testid="file-trust-card">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-app-secondary">Licence, bond and insurance</h3>
        <StatusPill status={allConfirmed ? 'confirmed' : 'found'} />
      </div>
      <ul className="divide-y divide-app">
        {lines.map((line) => {
          const Icon = line.state === 'bad' ? AlertCircle : line.state === 'warn' ? Clock : CheckCircle2;
          const color = line.state === 'bad' ? 'text-red-600 dark:text-red-400' : line.state === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-green-700 dark:text-green-400';
          const editingThis = answering?.key === line.key;
          const busy = busyKey === line.key;
          return (
            <li key={line.key} className="flex gap-2.5 py-2.5" data-testid="file-trust-line" data-state={line.state}>
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs text-app-secondary">{line.label}</div>
                <div className="text-sm font-semibold text-app">{line.value || line.source_value}</div>
                {line.response?.text && !editingThis && (
                  <p className="mt-1.5 border-l-2 border-app pl-2.5 text-sm text-app-secondary" data-testid="file-line-response">
                    <span className="font-medium text-app-strong">Your answer{responseDate(line.response.at) ? `, ${responseDate(line.response.at)}` : ''}:</span> {line.response.text}
                  </p>
                )}
                {line.can_respond && editingThis && (
                  <div className="mt-2 space-y-2">
                    <textarea
                      value={answering.value}
                      onChange={(e) => onAnswer(line.key, e.target.value.slice(0, RESPONSE_MAX))}
                      rows={3}
                      aria-label={`Your answer to: ${line.value || line.label}`}
                      placeholder="e.g. The new bond starts December 20; the state's record will show it after."
                      data-testid={`file-respond-input-${line.key}`}
                      className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <PrimaryButton onClick={() => onAct([line.key], 'respond', answering.value)} disabled={busy || !answering.value.trim()} testId={`file-respond-save-${line.key}`}>{busy ? 'Saving…' : 'Save answer'}</PrimaryButton>
                      <SecondaryButton onClick={() => onAnswer(line.key, null)} disabled={busy}>Cancel</SecondaryButton>
                      <span className="text-xs text-app-secondary">{answering.value.length}/{RESPONSE_MAX} · shown under this line on your page, with the date</span>
                    </div>
                  </div>
                )}
                {line.can_respond && !editingThis && (
                  <div className="mt-1 flex flex-wrap gap-3">
                    <button type="button" onClick={() => onAnswer(line.key, line.response?.text || '')} className="text-xs font-medium text-violet-700 hover:underline dark:text-violet-300" data-testid={`file-respond-${line.key}`}>
                      {line.response?.text ? 'Change your answer' : line.state === 'good' ? 'Add an answer' : 'Answer this line'}
                    </button>
                    {line.response?.text && (
                      <button type="button" onClick={() => onAct([line.key], 'unrespond')} disabled={busy} className="text-xs font-medium text-app-secondary hover:underline" data-testid={`file-unrespond-${line.key}`}>Remove it</button>
                    )}
                  </div>
                )}
                {errors[line.key] && line.key !== first.key && <div className="mt-2"><Notice tone="error">{errors[line.key]}</Notice></div>}
              </div>
            </li>
          );
        })}
      </ul>
      {confirmedAt && <p className="text-sm text-app-secondary">You confirmed these on {confirmedAt}.</p>}
      <SourceLine label={first.source_label} date={first.checked_on} official />
      {errors[first.key] && <Notice tone="error">{errors[first.key]}</Notice>}
      {!allConfirmed && <PrimaryButton onClick={() => onAct(lines.filter((l) => l.status !== 'confirmed').map((l) => l.key), 'confirm')} disabled={groupBusy} testId="file-trust-confirm">{groupBusy ? 'Saving…' : 'Confirm'}</PrimaryButton>}
    </section>
  );
}

/** The business's own website, read when the owner asks: what it says differently, taken a line at a time or all at once. */
function WebsiteCard({ businessId, website, onSaved }: { businessId: string; website: string; onSaved: () => Promise<void> }) {
  const [check, setCheck] = useState<WebsiteCheck | null>(null);
  // What is running: 'read', 'all' or a line's key.
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const run = async (what: string, work: () => Promise<void>) => {
    setBusy(what);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(refusalOf(e).message);
    } finally {
      setBusy(null);
    }
  };
  const read = () => run('read', async () => { setCheck(null); setCheck(await checkBusinessWebsite(businessId)); });
  const take = (what: string, changes: WebsiteChange[]) => run(what, async () => {
    try {
      for (const change of changes) {
        await takeFromWebsite(businessId, change);
        setCheck((cur) => cur && {
          ...cur, changes: cur.changes.filter((c) => c.key !== change.key), message: cur.message || 'Saved. Your page now says what your website says.',
        });
      }
    } finally {
      await onSaved();
    }
  });

  return (
    <section className="space-y-3 rounded-xl border border-app bg-surface p-4" data-testid="file-website-check">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-app-secondary">From your website</h3>
        <p className="mt-1 flex items-start gap-1.5 text-sm text-app-secondary">
          <Globe className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">See if {website.replace(/^https?:\/\/(www\.)?|\/$/gi, '')} has a newer phone, email or hours, and use them here.</span>
        </p>
      </div>

      {check && check.changes.length > 0 && (
        <ul className="divide-y divide-app border-y border-app">
          {check.changes.map((change) => (
            <li key={change.key} className="flex flex-wrap items-center justify-between gap-3 py-2.5" data-testid={`file-website-change-${change.key}`}>
              <div className="min-w-0 flex-1 basis-60">
                <div className="text-xs text-app-secondary">{change.label}</div>
                <div className="break-words text-sm font-semibold text-app">{change.found}</div>
                <div className="break-words text-xs text-app-secondary">{change.now ? `Your page says ${change.now}` : 'Your page has none'}</div>
              </div>
              <SecondaryButton onClick={() => void take(change.key, [change])} disabled={busy !== null} testId={`file-website-use-${change.key}`}>{busy === change.key ? 'Saving…' : 'Use this'}</SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      {check?.message && (check.changes.length === 0 || !check.message.startsWith('Saved')) && (
        <Notice tone={check.read ? 'info' : 'warn'} testId="file-website-message">{check.message}</Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap gap-2">
        {check && check.changes.length > 1 && (
          <PrimaryButton onClick={() => void take('all', check.changes)} disabled={busy !== null} testId="file-website-use-all">{busy === 'all' ? 'Saving…' : `Use all ${check.changes.length}`}</PrimaryButton>
        )}
        <SecondaryButton onClick={() => void read()} disabled={busy !== null} testId="file-website-read">{busy === 'read' ? 'Reading your website…' : check ? 'Check again' : 'Check your website'}</SecondaryButton>
      </div>
    </section>
  );
}

const CHANGE_ELSEWHERE: Record<string, { tab: string; text: string }> = {
  name: { tab: 'profile', text: 'Change it in Profile' },
  categories: { tab: 'profile', text: 'Change them in Profile' },
  address: { tab: 'locations', text: 'Change it in Locations & Hours' },
  hours: { tab: 'locations', text: 'Change them in Locations & Hours' },
};

function LineCard({ line, businessId, busy, error, editing, onEdit, onAct }: {
  line: FileLine;
  businessId: string;
  busy: boolean;
  error?: string;
  editing: string | null;
  onEdit: (value: string | null) => void;
  onAct: (action: Action, value?: string) => void;
}) {
  const at = shortDate(line.at);
  const elsewhere = CHANGE_ELSEWHERE[line.key];
  const shown = line.status === 'hidden' ? (line.value || line.owner_value || line.source_value) : line.value;
  const lower = line.label.toLowerCase();

  return (
    <section className="space-y-3 rounded-xl border border-app bg-surface p-4" data-testid={`file-line-${line.key}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-app-secondary">{line.label}</h3>
        <StatusPill status={line.status} />
      </div>

      {editing != null ? (
        <div className="space-y-2">
          {line.key === 'description'
            ? <textarea value={editing} onChange={(e) => onEdit(e.target.value)} rows={4} aria-label={line.label} className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm" />
            : <input value={editing} onChange={(e) => onEdit(e.target.value)} aria-label={line.label} data-testid={`file-fix-input-${line.key}`} className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm" />}
          <div className="flex gap-2">
            <PrimaryButton onClick={() => onAct('fix', editing)} disabled={busy || !editing.trim()} testId={`file-fix-save-${line.key}`}>{busy ? 'Saving…' : 'Save'}</PrimaryButton>
            <SecondaryButton onClick={() => onEdit(null)} disabled={busy}>Cancel</SecondaryButton>
          </div>
        </div>
      ) : line.status === 'missing' ? (
        <div>
          <p className="text-base font-semibold text-app">No public record has your {lower}</p>
          <p className="text-sm text-app-secondary">Add {line.key === 'hours' ? 'them' : 'it'} and your page shows {line.key === 'hours' ? 'them' : 'it'}.</p>
        </div>
      ) : (
        <div>
          <p className={`break-words text-base font-semibold ${line.status === 'hidden' ? 'text-app-secondary' : 'text-app'}`} data-testid="file-line-value">{shown || '—'}</p>
          {line.status === 'fixed' && (
            <p className="text-sm text-app-secondary">
              You changed this{at ? ` on ${at}` : ''}.{line.source_value && line.source_value !== line.value ? ` The record said ${line.source_value}.` : ''}
            </p>
          )}
          {line.status === 'confirmed' && at && <p className="text-sm text-app-secondary">You confirmed this on {at}.</p>}
          {line.status === 'hidden' && <p className="text-sm text-app-secondary">Not on your page. Only your team sees it here.</p>}
        </div>
      )}

      {line.source !== 'owner' && (
        <SourceLine
          label={line.source_label}
          date={line.checked_on}
          official={line.official}
          suffix={line.status === 'fixed' ? 'your page shows your answer' : undefined}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}

      {editing == null && (
        <div className="flex flex-wrap gap-2">
          {line.status === 'missing' ? (
            line.can_fix
              ? <PrimaryButton onClick={() => onEdit('')} testId={`file-add-${line.key}`}>Add your {lower}</PrimaryButton>
              : elsewhere && <Link href={`/app/businesses/${businessId}/dashboard?tab=${elsewhere.tab}`} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700" data-testid={`file-add-${line.key}`}>Add your {lower}</Link>
          ) : line.status === 'hidden' ? (
            <SecondaryButton onClick={() => onAct('unhide')} disabled={busy} testId={`file-unhide-${line.key}`}>Show it again</SecondaryButton>
          ) : (
            <>
              {line.status === 'found' && <PrimaryButton onClick={() => onAct('confirm')} disabled={busy} testId={`file-confirm-${line.key}`}>Confirm</PrimaryButton>}
              {line.can_fix && <SecondaryButton onClick={() => onEdit(line.value || line.source_value || '')} disabled={busy} testId={`file-fix-${line.key}`}>{line.status === 'fixed' ? 'Fix again' : 'Fix'}</SecondaryButton>}
              {line.can_hide && <SecondaryButton onClick={() => onAct('hide')} disabled={busy} testId={`file-hide-${line.key}`}>Hide</SecondaryButton>}
              {!line.can_fix && elsewhere && (
                <Link href={`/app/businesses/${businessId}/dashboard?tab=${elsewhere.tab}`} className="self-center text-sm font-medium text-violet-700 hover:underline dark:text-violet-300">{elsewhere.text}</Link>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
