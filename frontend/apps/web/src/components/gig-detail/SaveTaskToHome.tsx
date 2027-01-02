'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { House } from 'lucide-react';
import { gigs } from '@pantopus/api';
import { apiError } from '@/components/money/money';

const QUIET = 'min-h-[44px] rounded-xl border border-app-border px-4 font-semibold text-app-text hover:bg-app-hover disabled:opacity-60';

/**
 * A finished task kept in the poster's home record, only when they ask: they choose the home, read every field that is
 * saved and who can read it, and press Save. The same block as for a service request (components/dispatch/DispatchView).
 */
export default function SaveTaskToHome({ gigId }: { gigId: string }) {
  const [homes, setHomes] = useState<gigs.GigSaveHome[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [preview, setPreview] = useState<gigs.GigHomePreview | null>(null);
  const [saved, setSaved] = useState<gigs.GigHomeSaved | null>(null);
  const [price, setPrice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ words: string; age: boolean } | null>(null);

  useEffect(() => {
    let here = true;
    // An older server has nothing to save to: the block stays away.
    gigs.getGigHomeSave(gigId).then((now) => {
      if (!here) return;
      if (now.saved) setSaved(now); else setHomes(now.homes ?? []);
    }).catch(() => {});
    return () => { here = false; };
  }, [gigId]);

  if (!saved && !homes.length) return null;
  // With one home there is nothing to choose. With more, nothing is chosen for them.
  const homeId = homes.length === 1 ? homes[0].id : chosen;

  const go = async () => {
    if (busy || !homeId) return;
    setBusy(true);
    setProblem(null);
    try {
      const now = preview
        ? await gigs.saveGigToHome(gigId, { home_id: preview.home.id, review: preview.review, show_price: price })
        : await gigs.previewGigHomeSave(gigId, homeId);
      setPrice(false);
      if (now.saved) { setSaved(now); setPreview(null); } else setPreview(now);
    } catch (error) {
      const { code, message } = apiError(error);
      // What was read no longer holds: it goes, and so does the yes to it. After a lost answer the same press is safe.
      if (code?.startsWith('HOME_') || code === 'NOT_FOUND') { setPreview(null); setPrice(false); }
      setProblem({ words: message, age: code === 'HOME_RECORD_AGE' });
    }
    setBusy(false);
  };

  const others = preview?.other_readers ?? 0;
  const rows = preview ? [
    ['Work', preview.service],
    ['Date', new Date(preview.done_at).toLocaleDateString(undefined, { dateStyle: 'long' })],
    ...(preview.done_by ? [['Done by', preview.done_by]] : []),
  ] : [];
  return (
    <section className="space-y-3 rounded-xl border border-app-border bg-app-surface p-5 text-sm text-app-text-secondary" data-testid="gig.homeSave">
      <h3 className="flex items-center gap-2 text-base font-semibold text-app-text">
        <House className="h-5 w-5 flex-none text-app-text-secondary" aria-hidden />
        {saved ? 'Saved to your home' : preview ? `Save to ${preview.home.name}?` : 'Save to my home?'}
      </h3>
      <div aria-live="polite" className="space-y-3">
        {saved ? (
          <p role="status">
            This task is in the record of {saved.home?.name ?? 'your home'}.{' '}
            {saved.home ? <Link href={`/app/homes/${saved.home.id}/dashboard?tab=issues&view=history`} className="font-semibold text-app-link hover:underline">See it there</Link> : null}
          </p>
        ) : preview ? (
          <>
            {preview.home.address && preview.home.address !== preview.home.name ? <p>{preview.home.address}</p> : null}
            <dl className="divide-y divide-app-border-subtle">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-2">
                  <dt className="flex-none">{label}</dt>
                  <dd className="min-w-0 break-words text-right font-medium text-app-text">{value}</dd>
                </div>
              ))}
            </dl>
            {preview.price_cents ? (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-app-border px-3 py-2 text-app-text">
                <input type="checkbox" checked={price} disabled={busy} onChange={(event) => setPrice(event.target.checked)} className="h-5 w-5 flex-none" data-testid="gig.homeSave.price" />
                <span>
                  <span className="block font-medium">Also save the price, ${(preview.price_cents / 100).toFixed(2)}</span>
                  <span className="block text-app-text-secondary">Left out unless you tick it.</span>
                </span>
              </label>
            ) : null}
            <p className="font-medium text-app-text">{others === 0 ? 'Only you can read it now.' : `You and ${others} other ${others === 1 ? 'person' : 'people'} can read it now.`} People who can see this home’s record later can read it too.</p>
            <p>Nothing else is saved. Photos, notes and messages stay with the task.</p>
          </>
        ) : (
          <>
            <p>Keep what was done and when with your home. Nothing is saved until you read it and press Save.</p>
            {homes.length > 1 ? (
              <fieldset className="space-y-2">
                <legend className="mb-2 font-medium text-app-text">Which home was it for?</legend>
                {homes.map((home) => (
                  <label key={home.id} className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-app-border px-3 py-2 text-app-text">
                    <input type="radio" name={`home-save-${gigId}`} checked={chosen === home.id} disabled={busy} onChange={() => { setChosen(home.id); setProblem(null); }} className="h-5 w-5 flex-none" />
                    <span className="min-w-0 break-words">
                      <span className="block font-medium">{home.name}</span>
                      {home.address && home.address !== home.name ? <span className="block text-app-text-secondary">{home.address}</span> : null}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
          </>
        )}
        {problem ? (
          <p role="alert" className="text-app-text">
            {problem.words}{' '}
            {problem.age ? <Link href="/app/profile/edit#profile-date-of-birth" className="font-semibold text-app-link hover:underline">Add my date of birth</Link> : null}
          </p>
        ) : null}
      </div>
      {saved ? null : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !homeId} onClick={() => void go()} className={QUIET} data-testid="gig.homeSave.button">
            {busy ? (preview ? 'Saving…' : 'Checking…') : preview ? 'Save to my home' : 'See what would be saved'}
          </button>
          {preview ? (
            <button type="button" disabled={busy} onClick={() => { setPreview(null); setPrice(false); setProblem(null); }}
              className="min-h-[44px] rounded-xl px-4 font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
              Not now
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
