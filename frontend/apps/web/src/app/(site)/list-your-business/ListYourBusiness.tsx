'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import * as api from '@pantopus/api';
import { US_STATES } from '@pantopus/utils';
import { BUSINESS_CATEGORY_CHOICES, savedCategoryName } from '@/components/business/businessCategories';
import { createBusinessDraft } from '@/components/business/createDraft';
import { refusalOf } from '@/components/business/claim/claimApi';
import { nameInBusinessInvite } from '@/lib/businessInvite';

// "List your business" (founder, December 8): a name, what you do and where, then a page of your own. An invitation
// fills in the name. Signed out, what was typed waits in this browser while the person signs in or makes an account.
// The page is a draft until its owner presses Publish; only the city and state are asked for, never a street.

const KEPT = 'pantopus.listYourBusiness';
const KEPT_MS = 24 * 60 * 60 * 1000;
const SIGN_IN = `redirectTo=${encodeURIComponent('/list-your-business')}`;

interface Details { name: string; category: string; city: string; state: string }
const EMPTY: Details = { name: '', category: '', city: '', state: '' };

function kept(): Details | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEPT) || 'null') as (Details & { at?: number }) | null;
    if (!saved || Date.now() - Number(saved.at) > KEPT_MS) return null;
    return {
      name: String(saved.name || ''), category: String(saved.category || ''), city: String(saved.city || ''), state: String(saved.state || ''),
    };
  } catch {
    return null;
  }
}

function keep(details: Details | null) {
  try {
    if (details) localStorage.setItem(KEPT, JSON.stringify({ ...details, at: Date.now() }));
    else localStorage.removeItem(KEPT);
  } catch {
    // A private window that refuses storage: they type it again after signing in.
  }
}

const FIELD = 'mt-1 h-12 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text';
const PRIMARY = 'flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 px-4 text-base font-semibold text-white hover:bg-violet-700 disabled:opacity-60';
const SECONDARY = 'flex h-12 w-full items-center justify-center rounded-xl border border-app-border px-4 text-base font-semibold text-app-text hover:bg-app-hover';

export default function ListYourBusiness() {
  const [details, setDetails] = useState<Details>(EMPTY);
  const [invited, setInvited] = useState(false);
  const [step, setStep] = useState<'details' | 'signIn' | 'made' | 'live'>('details');
  const [made, setMade] = useState<{ id: string; username: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [existingMatch, setExistingMatch] = useState<api.businesses.PublicBusinessSearchCandidate | null>(null);

  // Check whether an existing Pantopus or public-registry listing already matches before creating a duplicate.
  useEffect(() => {
    const trimmed = details.name.trim();
    if (step !== 'details' || trimmed.length < 3) {
      setExistingMatch(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api.businesses
        .findPublicBusinesses({
          q: trimmed,
          city: details.city.trim() || undefined,
          state: details.state || undefined,
        })
        .then((res) => {
          if (cancelled) return;
          const lower = trimmed.toLowerCase();
          const hit = (res.results || []).find(
            (c) => c.name.trim().toLowerCase() === lower || (c.already_claimed && c.name.toLowerCase().includes(lower)),
          );
          setExistingMatch(hit ?? null);
        })
        .catch(() => {
          if (!cancelled) setExistingMatch(null);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [step, details.name, details.city, details.state]);

  // What an invitation carries wins over what this browser kept for another name.
  useEffect(() => {
    const read = () => {
      const name = nameInBusinessInvite(window.location.hash);
      const saved = kept();
      if (name) setInvited(true);
      if (name && saved?.name !== name) setDetails({ ...EMPTY, name });
      else if (saved) setDetails(saved);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const set = (key: keyof Details, value: string) => setDetails((d) => ({ ...d, [key]: value }));

  const make = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const name = details.name.trim();
    const city = details.city.trim();
    setError('');
    keep({ ...details, name, city });
    if (!api.hasActiveSession()) {
      setStep('signIn');
      return;
    }
    setBusy(true);
    try {
      const choice = BUSINESS_CATEGORY_CHOICES.find((c) => c.key === details.category);
      const category = savedCategoryName(choice);
      const me = await api.users.getMyProfile();
      const draft = made || await createBusinessDraft({
        name,
        email: me.email,
        businessType: choice?.entityType || 'for_profit',
        categories: category ? [category] : [],
      });
      setMade(draft);
      await api.businesses.updateBusiness(draft.id, { service_area: { city, state: details.state } });
      keep(null);
      setStep('made');
    } catch (e) {
      const refusal = refusalOf(e);
      if (refusal.status === 401) setStep('signIn');
      else setError(refusal.message);
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (!made || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.businesses.publishBusiness(made.id);
      setStep('live');
    } catch (e) {
      setError(refusalOf(e).message);
    } finally {
      setBusy(false);
    }
  };

  const problem = error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>;

  return (
    <main className="min-h-screen bg-app">
      <div className="mx-auto max-w-md px-4 py-8">
        <Link href="/" className="text-sm font-semibold text-app-text">Pantopus</Link>

        {step === 'details' && (
          <form onSubmit={make} className="mt-6 space-y-4" data-testid="list-business-form">
            <div>
              <h1 className="text-2xl font-bold text-app-text">List your business</h1>
              <p className="mt-1 text-base text-app-text-secondary">
                {invited ? 'A customer invited you. ' : ''}Make a free business page in about a minute.
              </p>
            </div>
            <label className="block text-sm font-medium text-app-text">
              Business name
              <input value={details.name} onChange={(e) => set('name', e.target.value)} required maxLength={100} autoComplete="organization" className={FIELD} data-testid="list-business-name" />
            </label>
            <label className="block text-sm font-medium text-app-text">
              What you do
              <select value={details.category} onChange={(e) => set('category', e.target.value)} required className={FIELD} data-testid="list-business-category">
                <option value="" disabled>Choose one</option>
                {BUSINESS_CATEGORY_CHOICES.map((c) => (
                  <option key={c.key} value={c.key}>{c.key === 'other' ? c.label : `${c.label} (${c.subline.split(' · ').slice(0, 2).join(', ').toLowerCase()})`}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-[2fr_1fr] gap-3">
              <label className="block text-sm font-medium text-app-text">
                City
                <input value={details.city} onChange={(e) => set('city', e.target.value)} required maxLength={100} autoComplete="address-level2" className={FIELD} data-testid="list-business-city" />
              </label>
              <label className="block text-sm font-medium text-app-text">
                State
                <select value={details.state} onChange={(e) => set('state', e.target.value)} required autoComplete="address-level1" className={FIELD} data-testid="list-business-state">
                  <option value="" disabled />
                  {US_STATES.map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}
                </select>
              </label>
            </div>
            <p className="text-sm text-app-text-secondary">Your street address is never asked for or shown. Nothing is public until you publish it.</p>
            {existingMatch ? (
              <div role="status" className="rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100">
                <p className="font-semibold">
                  {existingMatch.already_claimed
                    ? `“${existingMatch.name}” already has a claimed page on Pantopus.`
                    : `We found an existing public record for “${existingMatch.name}”.`}
                </p>
                <p className="mt-1">
                  {existingMatch.already_claimed && existingMatch.claimed_username ? (
                    <Link href={`/b/${encodeURIComponent(existingMatch.claimed_username)}`} className="font-semibold underline">
                      View existing page instead of creating a duplicate →
                    </Link>
                  ) : (
                    <Link
                      href={`/businesses?q=${encodeURIComponent(existingMatch.name)}#find-business`}
                      className="font-semibold underline"
                    >
                      Claim the existing record instead of creating a duplicate →
                    </Link>
                  )}
                </p>
              </div>
            ) : null}
            {problem}
            <button type="submit" disabled={busy} className={PRIMARY} data-testid="list-business-make">{busy ? 'Making your page…' : 'Make my page'}</button>
          </form>
        )}

        {step === 'signIn' && (
          <section className="mt-6 space-y-3" data-testid="list-business-sign-in">
            <h1 className="text-2xl font-bold text-app-text">Make it yours</h1>
            <p className="text-base text-app-text-secondary">Create a free account so only you can change your page. We&rsquo;ll keep what you typed.</p>
            <Link href={`/register?${SIGN_IN}`} className={PRIMARY}>Create an account</Link>
            <Link href={`/login?${SIGN_IN}`} className={SECONDARY}>I have an account</Link>
            <button type="button" onClick={() => setStep('details')} className="w-full py-2 text-sm text-app-text-secondary">Back</button>
          </section>
        )}

        {(step === 'made' || step === 'live') && made && (
          <section className="mt-6 space-y-3" data-testid={step === 'made' ? 'list-business-made' : 'list-business-live'}>
            <h1 className="text-2xl font-bold text-app-text">{step === 'made' ? 'Your page is ready' : 'Your page is live'}</h1>
            <p className="break-words text-base text-app-text-secondary">
              {step === 'made' ? 'Publish it now, or add photos and prices first.' : 'Share it with your customers:'}
              {step === 'live' && <> <Link href={`/b/${encodeURIComponent(made.username)}`} className="font-medium text-violet-700 underline">{`pantopus.com/b/${made.username}`}</Link></>}
            </p>
            {problem}
            {step === 'made' && <button type="button" onClick={() => void publish()} disabled={busy} className={PRIMARY} data-testid="list-business-publish">{busy ? 'Publishing…' : 'Publish my page'}</button>}
            <Link href={`/app/businesses/${made.id}/dashboard`} className={SECONDARY}>{step === 'made' ? 'Add more first' : 'Add photos and prices'}</Link>
          </section>
        )}
      </div>
    </main>
  );
}
