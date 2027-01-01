'use client';

import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Search, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import AdminCrewDays from '@/components/crew-day/AdminCrewDays';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import PaymentLinks from './PaymentLinks';

type CrewDay = api.admin.CrewDay;
type Household = api.admin.CrewDayHousehold;
type Mark = api.admin.CrewDayMark;

const PATH = '/app/admin/crew-days';
const cleanUsername = (text: string) => text.trim().replace(/^@+/, '');
const label = (who: { name: string | null; username: string | null }) =>
  (who.name && who.username ? `${who.name} (@${who.username})` : who.name || (who.username ? `@${who.username}` : 'Unnamed account'));
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const isForbidden = (err: unknown) => {
  const e = err as { statusCode?: number; status?: number } | null;
  return e?.statusCode === 403 || e?.status === 403;
};

// Crew Days the founder arranges by hand. A street gets one payment link that any house pays without an account; or, for
// households with one, mark the people Pantopus brought to a crew before the crew invoices them, so its invoice shows and
// charges the rate for a customer Pantopus brought. The households pay the same either way.
export default function AdminCrewDaysPage() {
  const router = useRouter();
  const [denied, setDenied] = useState(false);
  const [username, setUsername] = useState('');
  const [day, setDay] = useState<CrewDay | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState('');
  const [results, setResults] = useState<Mark[]>([]);
  const [markProblem, setMarkProblem] = useState('');

  // Back to the very address after signing in: an alarm's link names its case.
  useEffect(() => { if (!getAuthToken()) router.push(`/login?redirectTo=${encodeURIComponent(PATH + window.location.search)}`); }, [router]);

  const loadCrew = useCallback(async (crew: string) => {
    setBusy(true);
    setProblem('');
    setMarkProblem('');
    setResults([]);
    try {
      const found = await api.admin.getCrewDay(crew);
      setDay(found);
      setUsername(found.crew.username || crew);
      router.replace(`${PATH}?crew=${encodeURIComponent(found.crew.username || crew)}`, { scroll: false });
    } catch (err) {
      if (isForbidden(err)) setDenied(true);
      setDay(null);
      setProblem(errorText(err, 'Failed to load the crew'));
    } finally {
      setBusy(false);
    }
  }, [router]);

  // The crew stays in the address, so a reload shows it again.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('crew');
    if (asked) void loadCrew(asked);
  }, [loadCrew]);

  const find = (e: FormEvent) => {
    e.preventDefault();
    if (!busy && cleanUsername(username)) void loadCrew(cleanUsername(username));
  };

  const mark = async (e: FormEvent) => {
    e.preventDefault();
    const lines = people.split(/[\n,;]+/).map((line) => line.trim()).filter(Boolean);
    if (busy || !day?.crew.username || lines.length === 0) return;
    setBusy(true);
    setMarkProblem('');
    setResults([]);
    try {
      const { results: came, ...now } = await api.admin.markCrewDayHouseholds(day.crew.username, lines);
      setDay(now);
      setResults(came);
      // What couldn't be marked stays in the box to put right.
      setPeople(came.filter((r) => !['marked', 'already'].includes(r.outcome)).map((r) => r.typed).join('\n'));
    } catch (err) {
      setMarkProblem(errorText(err, 'Failed to mark them'));
    } finally {
      setBusy(false);
    }
  };

  const takeBack = async (household: Household) => {
    if (busy || !day?.crew.username) return;
    const sure = await confirmStore.open({
      title: `Take back the mark on ${label(household)}?`,
      description: `${day.crew.name || 'The crew'}'s next invoice to them carries its own-customer rate. If they never dealt with the crew, they also leave its customer list.`,
      confirmLabel: 'Take back',
      variant: 'destructive',
    });
    if (!sure) return;
    setBusy(true);
    try {
      setDay(await api.admin.unmarkCrewDayHousehold(day.crew.username, household.user_id));
      setResults([]);
    } catch (err) {
      toast.error(errorText(err, 'Failed to take the mark back'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border bg-app-surface">
        <button onClick={() => router.back()} className="grid h-11 w-11 flex-none place-items-center hover:bg-app-hover rounded-lg transition" aria-label="Back"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text flex-1">Crew Days</h1>
      </div>

      <div className="max-w-3xl mx-auto p-4 pb-40 space-y-6 lg:max-w-6xl lg:pr-24">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-crew-days-denied">
            <ShieldAlert className="w-14 h-14 text-app-text-muted mb-4" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="text-sm text-app-text-secondary mt-1">You do not have admin access.</p>
            <Link href="/app" className="mt-4 px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">
              Back to Pantopus
            </Link>
          </div>
        ) : (
          <>
            <Suspense><AdminCrewDays /></Suspense>
            <section className="rounded-xl border border-app-border bg-app-surface p-4">
              <h2 className="text-base font-semibold text-app-text">Days arranged by hand: the crew</h2>
              <p className="text-sm text-app-text-secondary mt-1">Type the username of the crew&rsquo;s business page.</p>
              <form onSubmit={find} className="mt-3 flex gap-2">
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Business username"
                  aria-label="Business username"
                  autoCapitalize="none"
                  className="min-h-11 flex-1 min-w-0 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text"
                  data-testid="admin-crew-days-crew"
                />
                <button
                  type="submit"
                  disabled={busy || !cleanUsername(username)}
                  className="inline-flex min-h-11 items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition"
                >
                  <Search className="w-4 h-4" />Find
                </button>
              </form>
              {day && (
                <div className="mt-3 rounded-lg bg-app-surface-sunken px-3 py-2" data-testid="admin-crew-days-rate">
                  <p className="text-sm font-medium text-app-text">{label(day.crew)}</p>
                  <p className="text-sm text-app-text-secondary mt-0.5">{day.rate.text}</p>
                </div>
              )}
              {problem && <p className="mt-3 text-sm text-red-600" role="alert">{problem}</p>}
            </section>

            {day && <PaymentLinks key={day.crew.id} day={day} busy={busy} onBusy={setBusy} onChange={setDay} />}

            {day && (
              <section className="rounded-xl border border-app-border bg-app-surface p-4">
                <h2 className="text-base font-semibold text-app-text">Mark households the crew will invoice</h2>
                <p className="text-sm text-app-text-secondary mt-1">
                  For houses with a Pantopus account that get an invoice instead of paying the link above. Do this before the crew sends a
                  quote or an invoice. For each house, mark the person the crew will invoice: one email address or username a line. The crew
                  can then invoice them and sees them on its customer list. They pay the same amount either way. The crew must send an
                  invoice: a payment link it makes itself always counts as its own customer.
                </p>
                <form onSubmit={mark} className="mt-3">
                  <textarea
                    value={people}
                    onChange={(e) => setPeople(e.target.value)}
                    rows={5}
                    aria-label="Email addresses or usernames, one a line"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text"
                    data-testid="admin-crew-days-people"
                  />
                  <button
                    type="submit"
                    disabled={busy || !people.trim()}
                    className="mt-2 px-3 py-2 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition"
                    data-testid="admin-crew-days-mark"
                  >
                    Mark as brought by Pantopus
                  </button>
                </form>
                {markProblem && <p className="mt-3 text-sm text-red-600" role="alert">{markProblem}</p>}
                <div role="status">
                  {results.length > 0 && (
                    <ul className="mt-3 space-y-1" data-testid="admin-crew-days-results">
                      {results.map((r) => (
                        <li key={r.typed} className="text-sm break-words">
                          <span className="font-medium text-app-text">{r.name ? `${r.name} · ${r.typed}` : r.typed}</span>{' '}
                          <span className={['marked', 'already'].includes(r.outcome) ? 'text-app-text-secondary' : 'text-red-600'}>{r.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            )}

            {day && (
              <section>
                <h2 className="text-base font-semibold text-app-text">Brought by Pantopus ({day.households.length})</h2>
                {day.households.length === 0 ? (
                  <p className="text-sm text-app-text-secondary mt-1">Nobody is marked for this crew yet.</p>
                ) : (
                  <ul className="mt-3 space-y-3" data-testid="admin-crew-days-list">
                    {day.households.map((h) => (
                      <li key={h.user_id} className="flex items-start gap-3 rounded-xl border border-app-border bg-app-surface p-4">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-app-text">{label(h)}</p>
                          <p className="text-sm text-app-text-secondary mt-0.5">{h.text}</p>
                        </div>
                        {h.can_take_back && (
                          <button
                            type="button"
                            aria-label={`Take back the mark on ${label(h)}`}
                            onClick={() => takeBack(h)}
                            disabled={busy}
                            className="px-3 py-1.5 rounded-lg text-sm font-medium text-app-text-secondary hover:bg-app-hover disabled:opacity-50 transition"
                          >
                            Take back
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
