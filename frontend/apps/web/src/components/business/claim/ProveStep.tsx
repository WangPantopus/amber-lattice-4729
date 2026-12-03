'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Check, ChevronRight, Copy, FileText, Globe, Lock, Mail, Phone, RefreshCw, Smartphone, StickyNote } from 'lucide-react';
import * as api from '@pantopus/api';
import {
  confirmDns, confirmDomainCode, confirmMailCode, confirmPhoneCode, proofTarget, refusalOf,
  startDns, startDomainCode, startMailCode, startPhoneCode,
  type ClaimResult, type CodeSent, type DnsStarted, type FindResult, type MailStarted, type ProofKind,
} from './claimApi';
import { CodeBoxes, Notice, PrimaryButton, SecondaryButton, TextButton, useCountdown, waitText } from './parts';
import { supportHref } from './IsThisYouStep';

// K3 · Prove it (the fastest proof first: a code to the record's or listing's phone, or to an address at the
// business's domain), K5 · each refusal where it happens, K6 · other ways (a code on the website, a postcard, a
// document) and "Skip for now", which keeps the business as a draft.

type Refusal = ReturnType<typeof refusalOf>;

export interface ProveOutcome {
  result: ClaimResult;
  method: ProofKind;
}

const PHONE_METHODS: ProofKind[] = ['registry_phone', 'catalog_phone'];

export default function ProveStep({ businessId, candidate, onProved, onSkip, onDocumentSent }: {
  businessId: string;
  candidate: FindResult;
  onProved: (outcome: ProveOutcome) => void;
  onSkip: () => void;
  onDocumentSent: () => void;
}) {
  const proofs = candidate.available_proofs.length ? candidate.available_proofs : (['document'] as ProofKind[]);
  const first = proofs[0];
  const [method, setMethod] = useState<ProofKind>(first);
  const [choosing, setChoosing] = useState(first === 'document');
  const [lastCodeMethod, setLastCodeMethod] = useState<ProofKind | null>(null);

  const choose = (next: ProofKind) => {
    if (PHONE_METHODS.includes(method) || method === 'domain_email') setLastCodeMethod(method);
    setMethod(next);
    setChoosing(false);
  };

  if (choosing) {
    return (
      <OtherWays
        candidate={candidate}
        proofs={proofs}
        current={method}
        backLabel={lastCodeMethod || (method !== 'document' ? method : null)}
        onBack={(m) => { setMethod(m); setChoosing(false); }}
        onChoose={choose}
        onSkip={onSkip}
      />
    );
  }

  const otherWay = () => setChoosing(true);
  if (PHONE_METHODS.includes(method)) {
    return <PhoneProof key={method} businessId={businessId} candidate={candidate} method={method} onProved={onProved} onOtherWay={otherWay} />;
  }
  if (method === 'domain_email') return <DomainProof businessId={businessId} candidate={candidate} onProved={onProved} onOtherWay={otherWay} />;
  if (method === 'dns_txt') return <DnsProof businessId={businessId} candidate={candidate} onProved={onProved} onOtherWay={otherWay} />;
  if (method === 'mail_code') return <MailProof businessId={businessId} candidate={candidate} onProved={onProved} onOtherWay={otherWay} onLater={onSkip} />;
  return <DocumentProof businessId={businessId} candidate={candidate} onSent={onDocumentSent} onOtherWay={otherWay} />;
}

export function StepHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="text-xl font-semibold text-app-text" data-testid="business-onboarding-heading">{title}</h1>
      {children && <p className="mt-1 text-sm text-app-text-secondary">{children}</p>}
    </div>
  );
}

// ─── A code: to a phone, an email address or by post ───────────────────────────

function CodeEntry({ intro, sent, busy, refusal, code, setCode, onConfirm, onResend, resendLabel = 'Send it again', extraRows, footnote, triesNote = true, goodFor = '10 minutes' }: {
  intro: ReactNode;
  sent: { resend_after_s?: number; evidence_id: string } | null;
  busy: boolean;
  refusal: Refusal | null;
  code: string;
  setCode: (c: string) => void;
  onConfirm: (c?: string) => void;
  onResend: () => void;
  resendLabel?: string;
  extraRows?: ReactNode;
  footnote?: ReactNode;
  triesNote?: boolean;
  goodFor?: string;
}) {
  const wait = useCountdown(sent?.resend_after_s, sent?.evidence_id);
  const wrong = refusal?.code === 'wrong_code';
  const limited = refusal?.code === 'too_many_codes';
  const retryAfter = Number(refusal?.data.retry_after_s) || 0;
  const resendWhen = limited ? (!retryAfter || retryAfter > 6 * 3600 ? 'tomorrow' : waitText(retryAfter)) : wait > 0 ? waitText(wait) : null;

  return (
    <div className="space-y-4">
      <p className="text-sm text-app-text-strong">{intro}</p>
      <CodeBoxes value={code} onChange={setCode} invalid={wrong} disabled={busy || !sent} onComplete={(c) => onConfirm(c)} />
      {wrong ? (
        <div data-testid="claim-refusal-wrong-code">
          <p className="text-sm font-semibold text-red-700 dark:text-red-300">
            That code doesn&apos;t match.{typeof refusal?.data.tries_left === 'number' ? ` ${refusal.data.tries_left} ${refusal.data.tries_left === 1 ? 'try' : 'tries'} left.` : ''}
          </p>
          <p className="mt-1 text-sm text-app-text-secondary">After the fifth wrong try this code stops working and you ask for a new one.</p>
        </div>
      ) : (
        sent && <p className="text-sm text-app-text-secondary">The code is good for {goodFor}.</p>
      )}

      <RefusalNotice refusal={refusal} onResend={onResend} />

      <div className="divide-y divide-app-border rounded-xl border border-app-border bg-app-surface">
        <button
          type="button"
          onClick={onResend}
          disabled={busy || !!resendWhen}
          data-testid="claim-resend"
          className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm disabled:cursor-default"
        >
          <RefreshCw className="h-4 w-4 text-app-text-secondary" aria-hidden="true" />
          <span className={`flex-1 ${resendWhen ? 'text-app-text-secondary' : 'font-medium text-app-text'}`}>{resendLabel}</span>
          {resendWhen && <span className="text-app-text-secondary">{resendWhen}</span>}
        </button>
        {extraRows}
      </div>
      {footnote}
      <div className="pt-1">
        <PrimaryButton onClick={() => onConfirm()} disabled={busy || code.length !== 6 || !sent} testId="claim-confirm-code">
          {busy && code.length === 6 ? 'Checking…' : 'Confirm'}
        </PrimaryButton>
        {triesNote && <p className="mt-2 text-xs text-app-text-secondary">5 tries. Nothing is claimed until the code matches.</p>}
      </div>
    </div>
  );
}

function RowButton({ icon, label, onClick, testId, disabled }: { icon: ReactNode; label: string; onClick: () => void; testId?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} data-testid={testId} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-app-hover disabled:opacity-50">
      <span className="text-app-text-strong" aria-hidden="true">{icon}</span>
      <span className="flex-1 font-medium text-app-text">{label}</span>
      <ChevronRight className="h-4 w-4 text-app-text-secondary" aria-hidden="true" />
    </button>
  );
}

/** The refusals a code step shows in place (K5); a wrong code is shown under the boxes instead. */
function RefusalNotice({ refusal, onResend, onCall, onOtherWay, retryLabel }: {
  refusal: Refusal | null;
  onResend?: () => void;
  onCall?: () => void;
  onOtherWay?: () => void;
  retryLabel?: string;
}) {
  if (!refusal || refusal.code === 'wrong_code') return null;
  switch (refusal.code) {
    case 'code_expired':
    case 'code_used':
      return (
        <Notice tone="warn" testId="claim-refusal-expired" action={onResend && <PrimaryButton onClick={onResend}>Send a new code</PrimaryButton>}>
          {refusal.message || 'That code ran out. Codes are good for 10 minutes.'}
        </Notice>
      );
    case 'too_many_tries':
      return (
        <Notice tone="warn" testId="claim-refusal-too-many-tries" action={onResend && <PrimaryButton onClick={onResend}>Send a new code</PrimaryButton>}>
          {refusal.message || 'That code stopped working after five wrong tries. Ask for a new one.'}
        </Notice>
      );
    case 'could_not_send':
      return (
        <Notice
          tone="warn"
          testId="claim-refusal-could-not-send"
          action={(
            <>
              {onResend && <PrimaryButton onClick={onResend}>{retryLabel || 'Try again'}</PrimaryButton>}
              {onCall && <SecondaryButton onClick={onCall}>Call me instead</SecondaryButton>}
            </>
          )}
        >
          {refusal.message || "We couldn't send the code just now. That didn't use up one of your codes."}
        </Notice>
      );
    case 'too_many_codes':
      return (
        <Notice tone="warn" testId="claim-refusal-too-many-codes">
          {refusal.message || "You've asked for 3 codes today, which is the limit. You can ask again tomorrow, or prove it another way now."}
        </Notice>
      );
    case 'record_linked':
      return (
        <Notice tone="error" testId="claim-refusal-record-linked" action={<a href={supportHref(refusal.data.support_url)} className="px-4 py-2 rounded-lg border border-app-border bg-app-surface text-sm font-medium text-app-text-strong hover:bg-app-hover">Write to support</a>}>
          {refusal.message || "Someone has already proved this business is theirs. If it's yours, write to us and a person will look into it."}
        </Notice>
      );
    default:
      return (
        <Notice tone="warn" testId={`claim-refusal-${refusal.code || 'other'}`} action={onOtherWay && <PrimaryButton onClick={onOtherWay}>Prove it another way</PrimaryButton>}>
          {refusal.message}
        </Notice>
      );
  }
}

// ─── K3 · A code to the record's or listing's phone ─────────────────────────────

function PhoneProof({ businessId, candidate, method, onProved, onOtherWay }: {
  businessId: string;
  candidate: FindResult;
  method: ProofKind;
  onProved: (o: ProveOutcome) => void;
  onOtherWay: () => void;
}) {
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [channel, setChannel] = useState<'sms' | 'call'>('sms');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const started = useRef(false);

  const send = async (how: 'sms' | 'call') => {
    setBusy(true);
    setRefusal(null);
    setCode('');
    try {
      const answer = await startPhoneCode(businessId, { ...proofTarget(candidate, method), channel: how });
      setSent(answer);
      setChannel(answer.channel || how);
    } catch (e) {
      setRefusal(refusalOf(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    // One code per visit to this step (React runs effects twice in development).
    if (started.current) return;
    started.current = true;
    void send('sms');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirm = async (typed?: string) => {
    const value = typed || code;
    if (!sent || value.length !== 6 || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      const result = await confirmPhoneCode(businessId, { evidence_id: sent.evidence_id, code: value });
      onProved({ result, method });
    } catch (e) {
      const r = refusalOf(e);
      setRefusal(r);
      if (r.code !== 'wrong_code') setCode('');
    } finally {
      setBusy(false);
    }
  };

  const whose = method === 'registry_phone' ? `the phone ${candidate.source_label} has on record` : 'the phone on its business listing';
  const hint = sent?.target_hint || candidate.phone_display || 'the phone on record';
  const startFailed = !sent && refusal;

  return (
    <div data-testid="claim-prove-phone">
      <StepHeading title={channel === 'call' ? 'Answer the call' : 'Enter the code'} />
      {startFailed && refusal.code !== 'could_not_send' && refusal.code !== 'too_many_codes' && refusal.code !== 'record_linked' ? (
        <div className="space-y-4">
          <RefusalNotice refusal={refusal} onOtherWay={onOtherWay} />
          {refusal.code !== 'no_phone_on_record' && refusal.code !== 'proof_unavailable' && (
            <SecondaryButton onClick={() => void send(channel)} disabled={busy}>Try again</SecondaryButton>
          )}
        </div>
      ) : (
        <CodeEntry
          intro={channel === 'call'
            ? <>We&apos;re calling <strong>{hint}</strong>, {whose} for {candidate.name}, to read you six digits.</>
            : <>We texted six digits to <strong>{hint}</strong>, {whose} for {candidate.name}.</>}
          sent={sent}
          busy={busy}
          refusal={refusal}
          code={code}
          setCode={setCode}
          onConfirm={(c) => void confirm(c)}
          onResend={() => void send(channel)}
          resendLabel={channel === 'call' ? 'Call again' : 'Send it again'}
          extraRows={(
            <>
              {channel === 'sms' && <RowButton icon={<Phone className="h-4 w-4" />} label="Call me instead" onClick={() => void send('call')} disabled={busy} testId="claim-call-instead" />}
              {channel === 'call' && <RowButton icon={<Smartphone className="h-4 w-4" />} label="Text me instead" onClick={() => void send('sms')} disabled={busy} />}
              <RowButton icon={<ArrowLeftRight className="h-4 w-4" />} label="Try another way" onClick={onOtherWay} testId="claim-try-another-way" />
            </>
          )}
          footnote={method === 'registry_phone' && (
            <p className="flex gap-2 text-sm text-app-text-secondary">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              We never show the full number, so only someone who answers that phone can claim this business.
            </p>
          )}
        />
      )}
      {startFailed && refusal.code === 'could_not_send' && (
        <div className="mt-4"><RefusalNotice refusal={refusal} onResend={() => void send(channel)} onCall={channel === 'sms' ? () => void send('call') : undefined} /></div>
      )}
    </div>
  );
}

// ─── An address at the business's own domain ───────────────────────────────────

function DomainProof({ businessId, candidate, onProved, onOtherWay }: {
  businessId: string;
  candidate: FindResult;
  onProved: (o: ProveOutcome) => void;
  onOtherWay: () => void;
}) {
  const domain = candidate.website_domain || '';
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const send = async () => {
    setBusy(true);
    setRefusal(null);
    setCode('');
    try {
      setSent(await startDomainCode(businessId, { email: email.trim(), ...proofTarget(candidate, 'domain_email') }));
    } catch (e) {
      setRefusal(refusalOf(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (typed?: string) => {
    const value = typed || code;
    if (!sent || value.length !== 6 || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      onProved({ result: await confirmDomainCode(businessId, { evidence_id: sent.evidence_id, code: value }), method: 'domain_email' });
    } catch (e) {
      const r = refusalOf(e);
      setRefusal(r);
      if (r.code !== 'wrong_code') setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (!sent) {
    return (
      <div data-testid="claim-prove-domain">
        <StepHeading title="Email at your domain">
          We send a code to an address at {domain || 'your website'}. Free mail like Gmail doesn&apos;t count.
        </StepHeading>
        <div className="space-y-4">
          <label className="block">
            <span className="block text-sm font-medium text-app-text-strong mb-1">Your email at {domain || 'your domain'}</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={domain ? `you@${domain}` : 'you@yourbusiness.com'}
              data-testid="claim-domain-email"
              className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
            />
          </label>
          {/* A wrong address is fixed in the box above; only a domain the server can't use needs another way. */}
          <RefusalNotice refusal={refusal} onResend={() => void send()} onOtherWay={['free_email_domain', 'domain_mismatch', 'bad_email'].includes(refusal?.code || '') ? undefined : onOtherWay} retryLabel="Send again" />
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton onClick={() => void send()} disabled={busy || !email.includes('@')} testId="claim-domain-send">
              {busy ? 'Sending…' : 'Send the code'}
            </PrimaryButton>
            <TextButton onClick={onOtherWay}>Try another way</TextButton>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="claim-prove-domain">
      <StepHeading title="Enter the code" />
      <CodeEntry
        intro={<>We emailed six digits to <strong>{sent.target_hint || email}</strong>.</>}
        sent={sent}
        busy={busy}
        refusal={refusal}
        code={code}
        setCode={setCode}
        onConfirm={(c) => void confirm(c)}
        onResend={() => void send()}
        extraRows={(
          <>
            <RowButton icon={<Mail className="h-4 w-4" />} label="Use another address" onClick={() => { setSent(null); setRefusal(null); }} />
            <RowButton icon={<ArrowLeftRight className="h-4 w-4" />} label="Try another way" onClick={onOtherWay} testId="claim-try-another-way" />
          </>
        )}
      />
    </div>
  );
}

// ─── A code on the website: a DNS TXT record or a meta tag ─────────────────────

function DnsProof({ businessId, candidate, onProved, onOtherWay }: {
  businessId: string;
  candidate: FindResult;
  onProved: (o: ProveOutcome) => void;
  onOtherWay: () => void;
}) {
  const [started, setStarted] = useState<DnsStarted | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [notYet, setNotYet] = useState(false);
  const once = useRef(false);

  const start = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      setStarted(await startDns(businessId, { ...proofTarget(candidate, 'dns_txt'), ...(candidate.website_domain ? { domain: candidate.website_domain } : {}) }));
    } catch (e) {
      setRefusal(refusalOf(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const check = async () => {
    if (!started) return;
    setBusy(true);
    setRefusal(null);
    setNotYet(false);
    try {
      onProved({ result: await confirmDns(businessId, { evidence_id: started.evidence_id }), method: 'dns_txt' });
    } catch (e) {
      const r = refusalOf(e);
      if (r.code === 'not_found_yet') setNotYet(true);
      else setRefusal(r);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="claim-prove-dns">
      <StepHeading title="Add a code to your website">
        Put this code in your domain&apos;s DNS, or on your homepage, then check. Either one proves it.
      </StepHeading>
      {!started && busy && <p className="text-sm text-app-text-secondary">Making your code…</p>}
      <RefusalNotice refusal={refusal} onOtherWay={onOtherWay} />
      {started && (
        <div className="space-y-4">
          <CopyBlock
            title={`A TXT record on ${started.domain}`}
            help="In your domain host's DNS settings, add a TXT record for the domain itself (host @) with this value."
            value={started.txt_record}
            testId="claim-dns-txt"
          />
          <CopyBlock
            title="Or a tag on your homepage"
            help="Paste it inside the <head> of your homepage."
            value={started.meta_tag}
            testId="claim-dns-meta"
          />
          {notYet && (
            <Notice tone="warn" testId="claim-refusal-not-found-yet">
              We didn&apos;t find the code yet. A DNS change can take a few minutes, sometimes longer. Check again in a little while.
            </Notice>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton onClick={() => void check()} disabled={busy} testId="claim-dns-check">{busy ? 'Checking…' : 'Check now'}</PrimaryButton>
            <TextButton onClick={onOtherWay}>Try another way</TextButton>
          </div>
        </div>
      )}
      {!started && !busy && refusal && <div className="mt-3"><TextButton onClick={() => void start()}>Try again</TextButton></div>}
    </div>
  );
}

function CopyBlock({ title, help, value, testId }: { title: string; help: string; value: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-4">
      <div className="text-sm font-semibold text-app-text">{title}</div>
      <p className="mt-0.5 text-xs text-app-text-secondary">{help}</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-app-surface-sunken px-2.5 py-2 text-xs text-app-text" data-testid={testId}>{value}</code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            } catch { /* the code stays selectable */ }
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-app-border px-2.5 py-1.5 text-xs font-medium text-app-text-strong hover:bg-app-hover"
        >
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

// ─── A postcard with a code ─────────────────────────────────────────────────────

function MailProof({ businessId, candidate, onProved, onOtherWay, onLater }: {
  businessId: string;
  candidate: FindResult;
  onProved: (o: ProveOutcome) => void;
  onOtherWay: () => void;
  onLater: () => void;
}) {
  const [sent, setSent] = useState<MailStarted | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const send = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      setSent(await startMailCode(businessId, proofTarget(candidate, 'mail_code')));
    } catch (e) {
      setRefusal(refusalOf(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (typed?: string) => {
    const value = typed || code;
    if (!sent || value.length !== 6 || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      onProved({ result: await confirmMailCode(businessId, { evidence_id: sent.evidence_id, code: value }), method: 'mail_code' });
    } catch (e) {
      const r = refusalOf(e);
      setRefusal(r);
      if (r.code !== 'wrong_code') setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (!sent) {
    return (
      <div data-testid="claim-prove-mail">
        <StepHeading title="A code in the mail">
          A postcard with a code goes to {candidate.name}&apos;s address{candidate.street ? `, ${candidate.street}` : ''}. It takes about a week.
        </StepHeading>
        <div className="space-y-4">
          <RefusalNotice refusal={refusal} onOtherWay={onOtherWay} />
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton onClick={() => void send()} disabled={busy} testId="claim-mail-send">{busy ? 'Sending…' : 'Mail me a code'}</PrimaryButton>
            <TextButton onClick={onOtherWay}>Try another way</TextButton>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="claim-prove-mail">
      <StepHeading title="Your postcard is on its way" />
      <CodeEntry
        intro={<>It goes to <strong>{sent.address_hint}</strong>{sent.expected_by ? `, and should arrive by ${longDate(sent.expected_by)}` : ''}. Enter its six digits here, or come back to your dashboard when it arrives.</>}
        sent={sent}
        busy={busy}
        refusal={refusal}
        code={code}
        setCode={setCode}
        onConfirm={(c) => void confirm(c)}
        onResend={() => void send()}
        resendLabel="Mail another card"
        triesNote={false}
        goodFor="30 days"
        extraRows={<RowButton icon={<StickyNote className="h-4 w-4" />} label="I'll enter it when it comes" onClick={onLater} testId="claim-mail-later" />}
      />
    </div>
  );
}

// ─── A document a person at Pantopus checks (the existing upload) ──────────────

function DocumentProof({ businessId, candidate, onSent, onOtherWay }: {
  businessId: string;
  candidate: FindResult;
  onSent: () => void;
  onOtherWay: () => void;
}) {
  const nonprofit = candidate.kind === 'nonprofit';
  const [type, setType] = useState(nonprofit ? 'tax_exempt_letter' : candidate.kind === 'contractor_licence' ? 'business_license' : 'state_registration');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const { file: uploaded } = await api.upload.uploadVerificationDocument(file);
      await api.businesses.uploadVerificationEvidence(businessId, { evidence_type: type, file_id: uploaded.id });
      setDone(true);
    } catch (e) {
      setError(refusalOf(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="claim-prove-document">
      <StepHeading title="A document">Upload your licence or registration. A person at Pantopus checks it.</StepHeading>
      {done ? (
        <div className="space-y-4">
          <Notice tone="success" testId="claim-document-sent">Sent. A person at Pantopus will check it and let you know. You can finish your page now.</Notice>
          <PrimaryButton onClick={onSent} testId="claim-document-continue">Continue</PrimaryButton>
        </div>
      ) : (
        <div className="space-y-4">
          <label className="block">
            <span className="block text-sm font-medium text-app-text-strong mb-1">What it is</span>
            <select value={type} onChange={(e) => setType(e.target.value)} className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm">
              <option value="business_license">A business or contractor licence</option>
              <option value="state_registration">A state registration</option>
              <option value="ein_letter">An IRS EIN letter</option>
              <option value="tax_exempt_letter">An IRS tax-exempt letter</option>
              <option value="utility_bill">A utility bill for the business&apos;s address</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-sm font-medium text-app-text-strong mb-1">The document (PDF or photo)</span>
            <input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} data-testid="claim-document-file" />
          </label>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton onClick={() => void submit()} disabled={busy || !file} testId="claim-document-submit">{busy ? 'Sending…' : 'Send for review'}</PrimaryButton>
            <TextButton onClick={onOtherWay}>Try another way</TextButton>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── K6 · Other ways to prove it ────────────────────────────────────────────────

const WAY_TEXT: Record<ProofKind, { title: string; body: (c: FindResult) => string; icon: ReactNode; cta: string }> = {
  registry_phone: { title: 'A text to the phone on record', body: (c) => `We text a code to the phone ${c.source_label} has on record.`, icon: <Smartphone className="h-5 w-5" />, cta: 'Continue with a text' },
  catalog_phone: { title: 'A text to the listed phone', body: () => 'We text a code to the phone on its business listing.', icon: <Smartphone className="h-5 w-5" />, cta: 'Continue with a text' },
  domain_email: { title: 'Email at your domain', body: (c) => `We send a code to an address at ${c.website_domain || 'your website'}. Free mail like Gmail doesn't count.`, icon: <Mail className="h-5 w-5" />, cta: 'Continue with email' },
  dns_txt: { title: 'A code on your website', body: (c) => `Add a short code to ${c.website_domain || 'your website'}'s DNS or homepage.`, icon: <Globe className="h-5 w-5" />, cta: 'Continue with your website' },
  mail_code: { title: 'A code in the mail', body: () => 'A postcard with a code goes to your business address. About a week.', icon: <StickyNote className="h-5 w-5" />, cta: 'Continue with a postcard' },
  document: { title: 'A document', body: () => 'Upload your licence or registration. A person at Pantopus checks it.', icon: <FileText className="h-5 w-5" />, cta: 'Continue with a document' },
};

function OtherWays({ candidate, proofs, current, backLabel, onBack, onChoose, onSkip }: {
  candidate: FindResult;
  proofs: ProofKind[];
  current: ProofKind;
  backLabel: ProofKind | null;
  onBack: (m: ProofKind) => void;
  onChoose: (m: ProofKind) => void;
  onSkip: () => void;
}) {
  const ways = Array.from(new Set([...proofs.filter((p) => p !== backLabel), 'document' as ProofKind]));
  const [picked, setPicked] = useState<ProofKind>(ways.find((w) => w !== current) || ways[0]);
  return (
    <div data-testid="claim-other-ways">
      <StepHeading title="Prove it another way">Pick the one that&apos;s easiest for {candidate.name}.</StepHeading>
      <div className="space-y-3" role="radiogroup" aria-label="Ways to prove it">
        {ways.map((way) => {
          const text = WAY_TEXT[way];
          const on = picked === way;
          return (
            <button
              key={way}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPicked(way)}
              data-testid={`claim-way-${way}`}
              className={`flex w-full items-center gap-3 rounded-xl border bg-app-surface p-4 text-left transition ${on ? 'border-violet-600 ring-1 ring-violet-600' : 'border-app-border hover:border-gray-400'}`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300" aria-hidden="true">{text.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-app-text">{text.title}</span>
                <span className="block text-sm text-app-text-secondary">{text.body(candidate)}</span>
              </span>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-violet-600' : 'border-app-border'}`} aria-hidden="true">
                {on && <span className="h-2.5 w-2.5 rounded-full bg-violet-600" />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-4">
        <Notice tone="info">
          An email, website code or mailed code verifies you when a public record or listing names the same domain or address. If none does, your page isn&apos;t marked verified.
        </Notice>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <PrimaryButton onClick={() => onChoose(picked)} testId="claim-way-continue">{WAY_TEXT[picked].cta}</PrimaryButton>
        {backLabel && (
          <TextButton onClick={() => onBack(backLabel)}>
            {PHONE_METHODS.includes(backLabel) ? 'Back to the phone code' : 'Back to the email code'}
          </TextButton>
        )}
      </div>
      <div className="mt-5 border-t border-app-border pt-4">
        <TextButton onClick={onSkip} testId="claim-skip">Skip for now</TextButton>
        <p className="mt-1 text-xs text-app-text-secondary">You can finish your page now. It isn&apos;t marked verified until you prove it, which you can do later from its dashboard.</p>
      </div>
    </div>
  );
}

function longDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
}
