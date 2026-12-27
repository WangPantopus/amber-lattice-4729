'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { mailCoupons } from '@pantopus/api';
import type { mailCoupons as api } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import OfferSettingsSheet from './OfferSettingsSheet';

export const savingsKey = ['mailbox', 'savings'] as const;
/** The person's own savings; read once the shelf is in view, and again after an offer was used. */
export const useSavings = (enabled = true) => useQuery({ queryKey: savingsKey, queryFn: () => mailCoupons.getSavings().then((answer) => answer.page), enabled, staleTime: 60_000, retry: 1 });

const card = 'rounded-2xl border border-app-border bg-app-surface p-4';
const over = 'text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary';
const quiet = 'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-app-border bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover';

function Rows({ rows }: { rows: api.SavingsRow[] }) {
  return (
    <dl className="mt-2.5 space-y-2.5">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-3 text-sm">
          <dt className="min-w-0 truncate text-app-text">{row.username ? <Link href={`/b/${encodeURIComponent(row.username)}`} className="hover:underline">{row.label}</Link> : row.label}</dt>
          <dd className="flex-shrink-0 font-semibold tabular-nums text-app-text">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * "Your savings" (docs/product/insights-2026-12-25, part 2): what this person saved this year, what is ready to use, and where
 * it came from. Theirs alone. Every amount and word is the server's.
 */
export default function SavingsPage({ drawer }: { drawer: string }) {
  const router = useRouter();
  const { data: page, error, refetch } = useSavings();
  const [settings, setSettings] = useState<string | null>(null);
  const back = `/app/mailbox/${drawer}`;

  return (
    <div className="flex h-full flex-col md:overflow-hidden" data-testid="savings-page">
      <div className="flex-1 md:min-h-0 md:overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl space-y-3 px-4 pb-24 pt-2 md:pt-5">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => router.push(back)} aria-label="Back to Mail" className="-ml-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-app-text-secondary hover:bg-app-hover hover:text-app-text">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <h1 className="text-lg font-bold text-app-text">Your savings</h1>
          </div>

          {!page ? (error ? (
            <p role="alert" className="text-sm text-app-text-secondary">{apiError(error).message} <button type="button" onClick={() => void refetch()} className="font-semibold text-primary-600 hover:underline">Try again</button></p>
          ) : (
            <div className="space-y-3" role="status" aria-label="Adding up your savings">{[132, 180, 110].map((h) => <div key={h} style={{ height: h }} className="animate-pulse rounded-2xl bg-app-surface-sunken" />)}</div>
          )) : (
            <>
              {page.year ? (
                <section className={card} aria-labelledby="savings-year">
                  <h2 id="savings-year" className={over}>{page.year.label}</h2>
                  <p className={`mt-1 text-2xl font-bold leading-snug ${page.year.good ? 'text-app-success' : 'text-app-text'}`} data-testid="savings-total">{page.year.text}</p>
                  <dl className="mt-3 grid grid-cols-3 gap-2">
                    {page.year.tiles.map((tile) => (
                      <div key={tile.label} className="flex flex-col gap-0.5 rounded-lg bg-app-surface-sunken px-3 py-2.5">
                        <dt className="text-[11.5px] font-semibold leading-tight text-app-text-secondary">{tile.label}</dt>
                        <dd className={`text-[19px] font-extrabold leading-tight tabular-nums ${tile.tone === 'warning' ? 'text-app-warning' : 'text-app-text'}`}>{tile.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}
              {page.empty ? (
                <section className={card}>
                  <h2 className={over}>Your savings</h2>
                  <p className="mt-1 text-xl font-bold text-app-text">{page.empty.title}</p>
                  <p className="mt-1 text-sm leading-6 text-app-text-secondary">{page.empty.body}</p>
                  {page.empty.button ? <Link href={back} className={`${quiet} mt-3`}>{page.empty.button}</Link> : null}
                </section>
              ) : null}
              {page.ready.length ? (
                <section className={card} aria-labelledby="savings-ready">
                  <h2 id="savings-ready" className={over}>Kept for later</h2>
                  <ul className="mt-1 divide-y divide-app-border-subtle">
                    {page.ready.map((item) => (
                      <li key={item.delivery_id}>
                        <Link href={`${back}/offers/${item.delivery_id}`} className="-mx-2 flex min-h-[56px] items-center gap-3 rounded-lg px-2 py-2 hover:bg-app-hover">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-app-text">{item.title}</span>
                            <span className="block truncate text-[13px] text-app-text-secondary">{item.business}</span>
                          </span>
                          <span className={`flex-shrink-0 text-[13px] font-semibold ${item.soon ? 'text-app-warning' : 'text-app-text-secondary'}`}>{item.ends_text}</span>
                          <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {page.sources.length ? <section className={card} aria-labelledby="savings-from"><h2 id="savings-from" className={over}>Where it came from</h2><Rows rows={page.sources} /></section> : null}
              {page.places.length ? <section className={card} aria-labelledby="savings-places"><h2 id="savings-places" className={over}>Your places</h2><Rows rows={page.places} /></section> : null}
              {page.get ? (
                <section className={card} aria-labelledby="savings-get">
                  <h2 id="savings-get" className={over}>What you get</h2>
                  <Rows rows={page.get.rows} />
                  <button type="button" onClick={() => setSettings(page.get!.home_id)} className={`${quiet} mt-3`}>{page.get.button}</button>
                </section>
              ) : null}
              {page.off ? (
                <section className={card}>
                  <p className="text-base font-bold text-app-text">{page.off.title}</p>
                  <p className="mt-1 text-sm leading-6 text-app-text-secondary">{page.off.body}</p>
                  <button type="button" onClick={() => setSettings(page.off!.home_id)} className={`${quiet} mt-3`}>{page.off.button}</button>
                </section>
              ) : null}
            </>
          )}
        </div>
      </div>
      <OfferSettingsSheet open={settings !== null} onClose={() => { setSettings(null); void refetch(); }} homes={settings ? [{ home_id: settings, label: null }] : []} initialHomeId={settings} />
    </div>
  );
}
