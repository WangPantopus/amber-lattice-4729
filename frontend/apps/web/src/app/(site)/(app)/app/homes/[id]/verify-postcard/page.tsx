'use client';

import Link from 'next/link';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { usePostalVerification } from '@/components/homes/postcard/usePostalVerification';
import { MAIL_STATE_COPY, postalMessage, triesLeft, validMailingAddress, type MailingAddress } from '@/components/homes/postcard/postcardModel';
import { residencyRequestLabel } from '@/components/homes/residencyProgressModel';
import { placeHomeQuery } from '@/components/archetypes/place';
import { useVerifyOptions } from '@/components/place/fastVerify/useVerifyOptions';
import ScannedCardPanel from '@/components/homes/postcard/ScannedCardPanel';
import { codeFromHash, takeScannedCard, wipeHash } from '@/components/homes/postcard/scannedCard';

const emptyAddress = (): MailingAddress => ({ line1: '', line2: '', city: '', state: '', postal_code: '', country: 'US' });
const isBlank = (a: MailingAddress) => [a.line1, a.line2, a.city, a.state, a.postal_code].every(v => !v.trim());
const button = 'min-h-11 rounded-xl border border-app-border px-4 py-3 text-sm font-semibold transition hover:bg-app-hover disabled:opacity-50';
const primary = `${button} w-full bg-emerald-700 text-white hover:bg-emerald-800`;
const panel = 'space-y-4 rounded-2xl border border-app-border bg-app-surface p-5';
const inputStyle = 'mt-1 min-h-11 w-full rounded-lg border border-app-border bg-app-background px-3 py-2 text-app-text';
/** The ways on when mail can't prove the address. Each opens a page that already exists. */
function NextSteps({ homeId, returnQuery, addressWrong = true }: { homeId: string; returnQuery: string; addressWrong?: boolean }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <Link className={`${button} block text-center`} href={`/app/homes/${homeId}/verify-residency${returnQuery}`}>Verify another way</Link>
    {addressWrong && <Link className={`${button} block text-center`} href={`/app/homes/new?joinHome=${homeId}`}>This address is wrong</Link>}
  </div>;
}
function Address({ address }: { address: MailingAddress }) {
  return <div className="break-words text-sm text-app-text-secondary">
    <p className="font-semibold text-app-text">{address.line1}</p>{address.line2 && <p>{address.line2}</p>}
    <p>{address.city}, {address.state} {address.postal_code}</p><p>{address.country}</p>
  </div>;
}
/** FASTVERIFY drawing M1: one tap mails the card to the Home's saved address (the status route's mailing_address). */
function MailCheck({ homeId, address, busy, onMail }: { homeId: string; address: MailingAddress; busy: boolean; onMail: () => void }) {
  const steps = [
    { title: 'Today', sub: 'We print your card.' },
    { title: 'In about a week', sub: 'It arrives in your mailbox.' },
    { title: 'You scan it', sub: 'Verified by mail. Residency letters and home Mail open.' },
  ];
  return <section className="space-y-4" aria-labelledby="mail-check-title" data-testid="mail-check">
    <div className={panel}>
      <p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Mailing to</p>
      <div className="break-words">
        <p className="text-lg font-semibold text-app-text">{address.line1}{address.line2 ? `, ${address.line2}` : ''}</p>
        <p className="text-sm text-app-text-secondary">{address.city}, {address.state} {address.postal_code}</p>
      </div>
      <Link className="inline-block min-h-11 py-2 text-sm font-semibold text-app-text underline-offset-2 hover:underline" href={`/app/homes/new?joinHome=${homeId}`}>Wrong address? Change it</Link>
    </div>
    <ol className={panel}>
      {steps.map((step, i) => <li key={step.title} className="flex items-start gap-3">
        <span aria-hidden className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-100 text-sm font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-200">{i + 1}</span>
        <span><span className="block text-[15px] text-app-text">{step.title}</span><span className="block text-sm text-app-text-secondary">{step.sub}</span></span>
      </li>)}
    </ol>
    <p className="flex items-start gap-2 text-sm text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />The code works only from your account, for 30 days.</p>
    <button className={primary} disabled={busy} onClick={onMail}>Mail my postcard</button>
    <p className="text-center text-xs text-app-text-secondary">Free. One card at a time.</p>
  </section>;
}
function VerifyPostcardContent() {
  const { id: homeId } = useParams<{ id: string }>();
  const search = useSearchParams();
  // Opened from Place (`?return=place`): back goes there, to this home.
  const toPlace = search.get('return') === 'place';
  const returnQuery = toPlace ? '?return=place' : '';
  const flow = usePostalVerification(homeId);
  const [address, setAddress] = useState<MailingAddress>(emptyAddress), [confirmed, setConfirmed] = useState(false);
  const [code, setCode] = useState(''), [cancel, setCancel] = useState(false);
  useEffect(() => { setAddress(emptyAddress()); setConfirmed(false); setCode(''); setCancel(false); }, [flow.lifetime]);
  const { pending, status, progress, busy } = flow;
  // FASTVERIFY: with the faster verification on, a request is one tap on the saved address (null with the flags off).
  const fastVerify = useVerifyOptions(homeId).data;
  // A scanned card's link (#c=<code>) fills the code in; after a sign-in it comes from this tab's storage. The
  // code is kept until a code is sent, so a reset of the page (Done on an old panel, a reopen) fills it in again.
  const [scanned, setScanned] = useState<string | null>(null);
  const linkCode = useRef<string | null>(null);
  useEffect(() => {
    const fromLink = codeFromHash(window.location.hash);
    if (fromLink) wipeHash();
    const code = fromLink ?? takeScannedCard(homeId);
    if (code) { linkCode.current = code; setScanned(code); }
  }, [homeId]);
  useEffect(() => {
    const kept = linkCode.current;
    // Filled: this person can use the code, so the "Did you ask for this card?" panel (shown on an error) is off.
    if (kept && status?.can_verify) { setCode((typed) => typed || kept); setScanned(null); }
  }, [scanned, status?.can_verify, flow.lifetime]);
  // A request must repeat the Home's saved address, so an empty form starts from it.
  const savedAddress = status?.can_request ? status.mailing_address : null;
  useEffect(() => {
    if (savedAddress) setAddress(previous => (isBlank(previous) ? { ...savedAddress } : previous));
  }, [savedAddress, flow.lifetime]);
  const outcome = pending?.outcome;
  const retainedAddress = pending?.kind === 'mail' ? (JSON.parse(pending.request_json) as { address: MailingAddress }).address : null;
  const update = (key: keyof MailingAddress, value: string) => { setAddress(previous => ({ ...previous, [key]: value })); setConfirmed(false); };
  const proven = status?.postcard?.status === 'verified' && progress?.current_access === 'shared';
  const unavailable = !flow.ready || flow.blocked;
  const mailState = status?.postcard?.mail_state;
  const mailCopy = mailState ? MAIL_STATE_COPY[mailState] : undefined;
  const mailEnded = mailState === 'returned' || mailState === 'rerouted' || mailState === 'failed';
  const oneTap = !!fastVerify && !unavailable && !pending && !!status?.can_request && !!savedAddress && validMailingAddress(savedAddress);
  return <main className="mx-auto max-w-lg space-y-6 px-4 py-6 pb-28 text-app-text" aria-busy={busy}>
    <Link href={toPlace ? `/app/place${placeHomeQuery(homeId)}` : `/app/homes/${homeId}/residency`} className="inline-block min-h-11 py-2 text-sm font-semibold text-app-text-secondary">{toPlace ? '← Your Place' : '← Residency status'}</Link>
    {oneTap ? <header>
      <p className="text-sm font-semibold text-app-text-secondary">Mail check</p>
      <h1 id="mail-check-title" className="mt-1 text-2xl font-semibold">Mail me a code</h1>
      <p className="mt-2 text-sm text-app-text-secondary">We mail a postcard to this home. Scan it when it arrives and you&apos;re done.</p>
    </header> : <header className="flex items-start gap-3">
      <Mail className="mt-1 h-7 w-7 shrink-0 text-emerald-700" aria-hidden="true" />
      <div><h1 className="text-2xl font-semibold">Verify by mail</h1>
        <p className="mt-2 text-sm text-app-text-secondary">We’ll mail a postcard with a code to this Home’s address. Enter the code when it arrives to verify that you live here.</p></div>
    </header>}
    {scanned && flow.error && !pending ? <section className={panel}><ScannedCardPanel card={{ homeId, code: scanned }} /></section> : null}
    {flow.error && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{flow.error}</p>}
    {busy && <p role="status">Checking…</p>}
    {unavailable ? <section className={panel}>
      <h2 className="font-semibold">{flow.error ? 'Couldn’t load this page' : 'Loading…'}</h2>
      {flow.error && <button className={button} onClick={flow.reopen}>Reload</button>}
    </section> : pending ? <section className={panel}>
      <h2 className="text-lg font-semibold">{outcome?.state === 'completed' ? pending.kind === 'code' ? 'Code accepted' : 'Postcard requested'
        : outcome?.state === 'cancelled' ? 'Attempt discarded' : outcome?.code === 'POSTCARD_DISPUTE_RECORDED' ? 'Proof sent for review'
          : outcome?.state === 'rejected' ? 'Couldn’t finish this' : 'Check your last attempt'}</h2>
      {retainedAddress && <><p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Mailing address</p><Address address={retainedAddress} /></>}
      {pending.kind === 'code' && <p className="text-sm text-app-text-secondary">Postcard reference: {pending.postcard_id?.slice(-8)}. For your security, the code you entered isn’t shown.</p>}
      <p className="text-sm text-app-text-secondary">{outcome?.state === 'completed'
        ? pending.kind === 'code' ? 'Your code was accepted. Residency status shows your access and anything still waiting on the household.'
          : 'We’ll mail it to this address. When it arrives, enter the code here.'
        : outcome?.state === 'cancelled' ? 'Nothing changed. This attempt was discarded before it took effect.'
          : outcome?.state === 'rejected' ? postalMessage(outcome.code)
            : 'We couldn’t confirm whether this went through. Check again, or try again.'}</p>
      {outcome?.code === 'POSTCARD_WRONG_CODE' && <p className="text-sm font-semibold">{outcome.attempts_remaining ? triesLeft(outcome.attempts_remaining) : 'No tries left. Request a new postcard.'}</p>}
      {flow.canAcknowledge ? <button className={primary} disabled={busy} onClick={() => { setCode(''); setConfirmed(false); void flow.acknowledge(); }}>Done</button>
        : <div className="grid gap-3 sm:grid-cols-2">
          <button className={button} disabled={busy} onClick={() => void flow.recover('status')}>Check again</button>
          <button className={button} disabled={busy} onClick={() => void flow.recover('retry')}>Try again</button>
          <button className={`${button} sm:col-span-2`} disabled={busy} onClick={() => setCancel(true)}>Discard attempt</button>
        </div>}
      {cancel && !flow.canAcknowledge && <section role="group" aria-labelledby="postal-cancel-title" className="space-y-3 border-t border-app-border pt-4">
        <h3 id="postal-cancel-title" className="font-semibold">Discard this attempt?</h3>
        <p className="text-sm text-app-text-secondary">If it already went through, it stays. Discarding can’t recall a postcard that’s already been mailed.</p>
        <div className="flex flex-wrap gap-3"><button className={button} autoFocus disabled={busy} onClick={() => setCancel(false)}>Keep it</button>
          <button className={button} disabled={busy} onClick={() => { setCancel(false); void flow.recover('cancel'); }}>Discard</button></div>
      </section>}
      <button className={button} disabled={busy} onClick={flow.reopen}>Reload</button>
    </section> : status ? <>
      {progress?.request && <section className={panel}><p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Your Home’s address</p>
        <p className="break-words text-sm">{residencyRequestLabel(progress.request)}</p></section>}
      {status.postcard && <section className={panel}>
        <h2 className="text-lg font-semibold">{mailCopy ? mailCopy.heading : status.postcard.status === 'verified' ? 'Address verified by mail' : status.postcard.status === 'expired' ? status.postcard.attempts_remaining === 0 ? 'No tries left for this postcard' : 'Postcard code expired'
          : status.postcard.status === 'cancelled' ? 'Postcard no longer active' : 'Your postcard'}</h2>
        {mailCopy && status.restriction !== 'POSTCARD_RETURNED_LIMIT' && <p className="text-sm text-app-text-secondary">{mailCopy.body}</p>}
        {/* FASTVERIFY: a card stopped by "This wasn't me" (or otherwise cancelled) says so. */}
        {fastVerify && !mailCopy && status.postcard.status === 'cancelled' && status.restriction !== 'POSTCARD_NO_LONGER_AVAILABLE' && <p className="text-sm text-app-text-secondary">{postalMessage('POSTCARD_NO_LONGER_AVAILABLE')}</p>}
        {status.request && <><p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Mailing address</p><Address address={status.request.address} /></>}
        {!mailCopy && !['verified', 'expired', 'cancelled'].includes(status.postcard.status) && <p className="text-sm text-app-text-secondary">{({ not_started: 'This postcard hasn’t been sent yet.',
          accepted: 'Your postcard is on its way.',
          unknown: 'We couldn’t confirm the postcard was sent. It may already be on its way; checking again won’t send another.',
          rejected: 'The mail service couldn’t send this postcard. Check the address and request another.' })[status.postcard.delivery]}</p>}
        <p className="text-sm text-app-text-secondary">Postcard reference: {status.postcard.id.slice(-8)}{!mailEnded && ` · Code expiry: ${new Date(status.postcard.expires_at).toLocaleDateString()}`}</p>
        {status.can_resume && <button className={primary} disabled={busy} onClick={() => void flow.resumeMail()}>Send the postcard</button>}
        {(mailEnded || mailState === 'delayed') && <NextSteps homeId={homeId} returnQuery={returnQuery} addressWrong={mailEnded} />}
      </section>}
      {status.restriction && <p role="status" className="rounded-xl border border-app-border p-4 text-sm">{postalMessage(status.restriction)}</p>}
      {status.restriction === 'POSTCARD_RETURNED_LIMIT' && !mailEnded && <NextSteps homeId={homeId} returnQuery={returnQuery} />}
      {status.can_verify && <form className={panel} onSubmit={event => { event.preventDefault(); linkCode.current = null; void flow.verify(code); }}>
        <h2 className="text-lg font-semibold">Enter your postcard code</h2>
        <p className="text-sm text-app-text-secondary">Enter the code printed on the postcard.</p>
        <label className="block text-sm font-medium" htmlFor="postal-code">Postcard code</label>
        <input id="postal-code" type="text" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false}
          value={code} maxLength={8} onChange={event => setCode(event.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase())}
          disabled={busy} className={`${inputStyle} text-center text-2xl tracking-widest`} />
        <p className="text-sm text-app-text-secondary">{triesLeft(status.postcard?.attempts_remaining ?? 0)}</p>
        <button className={primary} disabled={busy || !/^[a-z0-9]{6,8}$/i.test(code)}>Verify code</button>
      </form>}
      {oneTap && savedAddress && <MailCheck homeId={homeId} address={savedAddress} busy={busy} onMail={() => void flow.requestMail(savedAddress)} />}
      {status.can_request && !oneTap && <form className={panel} onSubmit={event => { event.preventDefault(); if (confirmed) void flow.requestMail(address); }}>
        <h2 className="text-lg font-semibold">Confirm your mailing address</h2>
        <p className="text-sm text-app-text-secondary">Enter the street and apartment exactly as they are for this Home. We check the address before mailing.</p>
        {status.request && <button type="button" className={button} onClick={() => { setAddress({ ...status.request!.address }); setConfirmed(false); }}>Use the saved address</button>}
        {([{ key: 'line1', label: 'Street address', max: 255, auto: 'address-line1' }, { key: 'line2', label: 'Apartment, suite or unit (optional)', max: 255, auto: 'address-line2' },
          { key: 'city', label: 'City', max: 100, auto: 'address-level2' }, { key: 'state', label: 'State', max: 50, auto: 'address-level1' },
          { key: 'postal_code', label: 'ZIP code', max: 20, auto: 'postal-code' }] as const).map(field => <label key={field.key} className="block text-sm font-medium">
          {field.label}<input className={inputStyle} value={address[field.key]} maxLength={field.max} autoComplete={field.auto}
            required={field.key !== 'line2'} disabled={busy} onChange={event => update(field.key, event.target.value)} /></label>)}
        <p className="text-sm text-app-text-secondary">Country: United States</p>
        <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={confirmed}
          disabled={busy} onChange={event => setConfirmed(event.target.checked)} /><span>I confirm the street and apartment above are the address I want to verify.</span></label>
        <button className={primary} disabled={busy || !confirmed || !validMailingAddress(address)}>{mailEnded ? 'Send another postcard' : 'Request postcard'}</button>
      </form>}
      <section className={panel}>
        <div className="flex items-start gap-2"><ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <p className="text-sm">{progress?.current_access === 'shared' ? 'You can open this Home. What you can do depends on your role.'
            : progress?.probation === 'active' ? 'You’re on probation until someone in the household says yes or you verify your address by mail.'
              : progress?.next_step === 'household_review' ? 'Your residency is waiting for household review.' : 'Residency status shows your access and next step.'}</p></div>
        <Link className={`${button} block text-center`} href={`/app/homes/${homeId}/residency`}>Check residency status</Link>
        {/* A code that proved the address opens Place on what that opened (`verified=1`). */}
        {toPlace ? <Link className={`${button} block text-center`} href={`/app/place?${proven ? 'verified=1&' : ''}home=${encodeURIComponent(homeId)}`}>Return to Place</Link>
          : progress?.current_access === 'shared' && <Link className={`${button} block text-center`} href={`/app/homes/${homeId}/dashboard`}>Open Home</Link>}
      </section>
      <button className={`${button} w-full`} disabled={busy} onClick={() => void flow.refresh()}>Refresh mail status</button>
    </> : !busy && <button className={`${button} w-full`} onClick={() => void flow.refresh()}>Retry mail status</button>}
  </main>;
}
export default function VerifyPostcardPage() {
  const { id: homeId } = useParams<{ id: string }>();
  return <Suspense fallback={<p role="status" className="p-6">Loading mail verification…</p>}><VerifyPostcardContent key={homeId} /></Suspense>;
}
