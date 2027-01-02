'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { stampEntryIntent } from '@/lib/entryIntent';
import { searchFailedText } from '@/lib/searchText';

// The words a record uses for a licence or registration in force (backend/services/publicRecords GOOD_STATUS).
const GOOD_STATUS = /^(active|open|current|licensed|issued|unconditional exemption|in good standing|good standing)$/i;

/** A state counts once both its letters are there. */
const wholeState = (typed: string) => { const state = typed.trim().toUpperCase(); return state.length === 2 ? state : ''; };

function claimDestination(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const target = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? target : `/register?redirectTo=${encodeURIComponent(target)}`;
}

export default function BusinessLookupHero() {
  const params = useSearchParams();
  const initialQ = (params.get('q') || '').trim();
  const initialCity = (params.get('city') || '').trim();
  const initialState = (params.get('state') || '').trim().toUpperCase().slice(0, 2);

  const [qInput, setQInput] = useState(initialQ);
  const [cityInput, setCityInput] = useState(initialCity);
  const [stateInput, setStateInput] = useState(initialState);
  const [submitted, setSubmitted] = useState<{ q: string; city: string; state: string } | null>(
    initialQ.length >= 2 ? { q: initialQ, city: initialCity, state: initialState } : null,
  );

  // Debounce live typing once the visitor types 3+ characters so the search feels instant.
  useEffect(() => {
    const trimmed = qInput.trim();
    if (trimmed.length < 3) {
      // Emptied: what the words before found goes with them. Two letters wait for the button.
      setSubmitted((was) => (was && was.q === trimmed ? was : null));
      return undefined;
    }
    const id = window.setTimeout(() => setSubmitted({ q: trimmed, city: cityInput.trim(), state: wholeState(stateInput) }), 320);
    return () => window.clearTimeout(id);
  }, [qInput, cityInput, stateInput]);

  // Looked a business up (Growth G6.1): came in by the business door.
  useEffect(() => { if (submitted) stampEntryIntent('business'); }, [submitted]);

  const search = useQuery({
    queryKey: ['public', 'businesses', 'find', submitted?.q || '', submitted?.city || '', submitted?.state || ''],
    queryFn: () => api.businesses.findPublicBusinesses({
      q: submitted!.q,
      city: submitted!.city || undefined,
      state: submitted!.state || undefined,
    }),
    enabled: Boolean(submitted && submitted.q.length >= 2),
    staleTime: 60 * 1000,
    retry: false,
    // The last matches stay until the next ones are here.
    placeholderData: submitted ? keepPreviousData : undefined,
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = qInput.trim();
    if (trimmed.length < 2) return;
    setSubmitted({ q: trimmed, city: cityInput.trim(), state: wholeState(stateInput) });
  };

  const results = search.data?.results || [];
  const phoneBlocked = Boolean(search.data?.phone_requires_signin);
  const searched = Boolean(submitted && submitted.q.length >= 2);
  const looking = search.isFetching || (submitted != null && submitted.q !== qInput.trim());

  return (
    <div id="find-business" style={{ marginTop: 22, maxWidth: 740, scrollMarginTop: 80 }}>
      <form
        onSubmit={onSubmit}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          alignItems: 'center',
        }}
      >
        <input
          id="business-lookup-input"
          autoCorrect="off"
          type="text"
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
          placeholder="Business name or license number…"
          aria-label="Business name or license number"
          style={{
            flex: '1 1 260px',
            minWidth: 0,
            height: 48,
            padding: '0 16px',
            borderRadius: 999,
            border: '1px solid rgba(255,255,255,0.24)',
            background: 'rgba(9,14,32,0.78)',
            color: '#f4f1e8',
            fontSize: 15,
            outline: 'none',
          }}
        />
        <input
          type="text"
          value={cityInput}
          onChange={(e) => setCityInput(e.target.value)}
          placeholder="City (optional)"
          aria-label="City"
          style={{
            flex: '0 1 150px',
            minWidth: 110,
            height: 48,
            padding: '0 14px',
            borderRadius: 999,
            border: '1px solid rgba(255,255,255,0.18)',
            background: 'rgba(9,14,32,0.64)',
            color: '#f4f1e8',
            fontSize: 14,
            outline: 'none',
          }}
        />
        <input
          type="text"
          value={stateInput}
          onChange={(e) => setStateInput(e.target.value.toUpperCase().slice(0, 2))}
          placeholder="ST"
          aria-label="Two-letter state code"
          maxLength={2}
          style={{
            width: 64,
            height: 48,
            padding: '0 12px',
            borderRadius: 999,
            border: '1px solid rgba(255,255,255,0.18)',
            background: 'rgba(9,14,32,0.64)',
            color: '#f4f1e8',
            fontSize: 14,
            textAlign: 'center',
            outline: 'none',
          }}
        />
        <button
          type="submit"
          style={{
            height: 48,
            padding: '0 22px',
            borderRadius: 999,
            border: 0,
            background: '#ffc867',
            color: '#2b1c02',
            fontWeight: 700,
            fontSize: 15,
            cursor: 'pointer',
          }}
        >
          {search.isFetching ? 'Searching…' : 'Check record'}
        </button>
      </form>

      <p style={{ marginTop: 10, fontSize: 13, color: 'rgba(201,206,226,0.85)', lineHeight: 1.45 }}>
        Checks Pantopus’s business catalog and official federal, state &amp; local registries — no account needed.
        Claimed pages, checked credentials and live openings are labeled separately. Businesses can’t pay to rank higher
        in regular search results.
      </p>

      {searched && (
        <div
          aria-live="polite"
          style={{
            marginTop: 16,
            display: 'grid',
            gap: 10,
          }}
        >
          {looking && !search.isError && results.length === 0 && !phoneBlocked && (
            <div style={{ padding: 14, borderRadius: 14, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(13,20,44,0.72)', fontSize: 14 }}>
              Searching public business records…
            </div>
          )}

          {search.isError && (
            <div role="alert" style={{ padding: 14, borderRadius: 14, border: '1px solid rgba(248,113,113,0.4)', background: 'rgba(69,10,10,0.45)', fontSize: 14 }}>
              {searchFailedText(search.error, 'Couldn’t search right now.')}{' '}
              <button type="button" onClick={() => void search.refetch()} style={{ color: '#ffc867', textDecoration: 'underline', background: 'none', border: 0, padding: 0, font: 'inherit', cursor: 'pointer' }}>Try again</button>. You can still{' '}
              <Link href="/list-your-business" style={{ color: '#ffc867', textDecoration: 'underline' }}>list your business free</Link>.
            </div>
          )}

          {phoneBlocked && (
            <div role="status" style={{ padding: 14, borderRadius: 14, border: '1px solid rgba(255,255,255,0.16)', background: 'rgba(13,20,44,0.78)', fontSize: 14 }}>
              Phone lookups require signing in so personal numbers can’t be searched publicly. Search by your business name or state license number instead, or{' '}
              <Link href="/login?redirectTo=%2Fapp%2Fbusiness%2Fnew" style={{ color: '#ffc867', textDecoration: 'underline' }}>sign in</Link>.
            </div>
          )}

          {!looking && !phoneBlocked && !search.isError && results.length === 0 && (
            <div style={{ padding: 16, borderRadius: 14, border: '1px solid rgba(255,255,255,0.16)', background: 'rgba(13,20,44,0.78)', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 14 }}>No public listing matched “{submitted?.q}”.</span>
              <Link
                href="/list-your-business"
                style={{ padding: '9px 16px', borderRadius: 999, background: '#ffc867', color: '#2b1c02', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}
              >
                List your business free →
              </Link>
            </div>
          )}

          {results.map((item) => {
            const place = [item.city, item.state].filter(Boolean).join(', ');
            const dest = claimDestination(item);
            return (
              <div
                key={item.candidate_id}
                style={{
                  padding: '14px 16px',
                  borderRadius: 16,
                  border: '1px solid rgba(255,255,255,0.16)',
                  background: 'rgba(13,20,44,0.82)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 12,
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ minWidth: 200, flex: '1 1 280px' }}>
                  <div style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: item.already_claimed ? '#6ee7b7' : '#c9cee2', marginBottom: 3 }}>
                    {item.already_claimed ? 'On Pantopus · Claimed' : 'Registry record · Unclaimed (not bookable)'}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 }}>
                    <strong style={{ fontSize: 16, color: '#f4f1e8' }}>{item.name}</strong>
                    {(item.category || place) && (
                      <span style={{ fontSize: 13, color: 'rgba(201,206,226,0.8)' }}>
                        {[item.category, place].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>
                  {item.badges.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {item.badges.map((b) => {
                        // A green check only for a record that says it is in force; any other is named as it is.
                        const inForce = GOOD_STATUS.test(b.status || '');
                        return (
                        <span
                          key={`${b.label}-${b.status || ''}`}
                          style={{
                            padding: '3px 9px',
                            borderRadius: 999,
                            background: inForce ? 'rgba(16,185,129,0.14)' : 'rgba(255,255,255,0.08)',
                            border: inForce ? '1px solid rgba(52,211,153,0.3)' : '1px solid rgba(255,255,255,0.18)',
                            color: inForce ? '#6ee7b7' : '#c9cee2',
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {inForce ? '✓ ' : ''}{b.label}{b.status ? ` · ${b.status}` : ''}{b.checked_on ? ` (${b.checked_on})` : ''}
                        </span>
                        );
                      })}
                    </div>
                  )}
                  {item.proof_methods.length > 0 && !item.already_claimed && (
                    <div style={{ marginTop: 6, fontSize: 12, color: 'rgba(143,152,185,0.95)' }}>
                      Verify in minutes via {item.proof_methods.slice(0, 3).join(', ')}
                    </div>
                  )}
                </div>

                <Link
                  href={dest}
                  style={{
                    padding: '10px 16px',
                    borderRadius: 999,
                    background: item.already_claimed ? 'rgba(255,255,255,0.12)' : '#ffc867',
                    color: item.already_claimed ? '#f4f1e8' : '#2b1c02',
                    border: item.already_claimed ? '1px solid rgba(255,255,255,0.22)' : 'none',
                    fontWeight: 700,
                    fontSize: 13,
                    textDecoration: 'none',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.already_claimed && item.claimed_username
                    ? `View /b/${item.claimed_username} →`
                    : item.already_claimed
                      ? 'Already claimed'
                      : 'This is mine — Claim free →'}
                </Link>
              </div>
            );
          })}

          {results.length > 0 && (
            <div style={{ fontSize: 13, color: 'rgba(201,206,226,0.85)', paddingTop: 4 }}>
              Don’t see your business?{' '}
              <Link href="/list-your-business" style={{ color: '#ffc867', textDecoration: 'underline' }}>
                List your business free in 2 minutes →
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
