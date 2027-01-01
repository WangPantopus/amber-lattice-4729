'use client';

import type { ReactNode } from 'react';
import { Mail, Smartphone, Store } from 'lucide-react';
import { isFromWebsite, namesReadAlike, type FindResult } from './claimApi';
import { Notice, PrimaryButton, SecondaryButton, SourceBadge } from './parts';
import { placeLine } from './FindStep';

// K2 · Is this you? One record in full, with its source and date, a masked phone, and "This is my business".

export function supportHref(supportUrl: unknown): string {
  return typeof supportUrl === 'string' && supportUrl ? supportUrl : 'mailto:support@pantopus.com?subject=Business%20claim';
}

export default function IsThisYouStep({ result, busy, refusal, onConfirm, onNotMine, businessName }: {
  result: FindResult;
  /** Claim mode: the business being proved. When the record's name doesn't read as it, K2 asks first. */
  businessName?: string | null;
  busy: boolean;
  /** A refusal of this record: someone already proved it (record_linked), or the step couldn't go on. */
  refusal: { code: string | null; message: string; data: Record<string, unknown> } | null;
  onConfirm: () => void;
  onNotMine: () => void;
}) {
  const isRecord = result.source === 'public_record';
  // Linked to this same business already (claim mode): nothing to prove again.
  const mine = result.claimed_by_this_business;
  const claimed = !mine && (result.already_claimed || refusal?.code === 'record_linked');
  const noPhoneOnRecord = isRecord && !result.phone_display && !result.available_proofs.includes('registry_phone');
  const fastest = result.available_proofs[0];
  const askName = !!businessName && !mine && !claimed && !namesReadAlike(businessName, result.name);

  const rows: { label: string; value: ReactNode }[] = [];
  if (result.licence) rows.push({ label: 'License', value: result.licence });
  if (result.category) rows.push({ label: 'Type', value: result.category });
  if (result.status) {
    const active = /^(active|current|good|unconditional|exempt)/i.test(result.status);
    rows.push({
      label: 'Status',
      value: (
        <span className="inline-flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${active ? 'bg-green-600' : 'bg-amber-500'}`} aria-hidden="true" />
          {titleCase(result.status)}{result.since ? ` since ${result.since}` : ''}
        </span>
      ),
    });
  }
  if (result.street) rows.push({ label: 'Address', value: [result.street, placeLine(result)].filter(Boolean).join(', ') });
  // "Phone on record" is the record's own, masked number; a public number from a tied listing is just "Phone".
  if (isRecord && (result.phone_masked || !result.phone_display)) rows.push({ label: 'Phone on record', value: result.phone_display || 'None' });
  else if (result.phone_display) rows.push({ label: 'Phone', value: result.phone_display });
  if (result.website_domain) rows.push({ label: 'Website', value: result.website_domain });

  return (
    <div className="space-y-4" data-testid="claim-is-this-you">
      <div className="rounded-xl border border-app-border bg-app-surface">
        <div className="flex items-center gap-3 p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
            <Store className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="break-words text-base font-semibold text-app-text">{result.name}</div>
            <div className="truncate text-sm text-app-text-secondary">{placeLine(result)}</div>
          </div>
          {(claimed || mine) && <span className="rounded-full bg-app-surface-sunken px-2 py-0.5 text-xs font-medium text-app-text-secondary">{mine ? 'Yours' : 'Claimed'}</span>}
        </div>
        <dl className="divide-y divide-app-border border-t border-app-border px-4">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 py-2.5 text-sm">
              <dt className="text-app-text-secondary">{row.label}</dt>
              <dd className="text-right font-medium text-app-text">{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="border-t border-app-border px-4 py-2.5">
          <SourceBadge source={result.source} label={result.source === 'map_place' ? 'On the map' : result.source_label} date={result.checked_on} />
        </div>
      </div>

      {askName && (
        <Notice tone="info" testId="claim-name-check">
          {isRecord ? 'The record says' : 'The listing says'} <strong>{result.name}</strong>. Is that this business?
        </Notice>
      )}

      {mine ? (
        <Notice tone="success" testId="claim-already-yours">This record is already linked to your business. There&apos;s nothing more to prove for it.</Notice>
      ) : claimed ? (
        <Notice
          tone="error"
          testId="claim-refusal-record-linked"
          action={<a href={supportHref(refusal?.data.support_url)} className="px-4 py-2 rounded-lg border border-app-border bg-app-surface text-sm font-medium text-app-text-strong hover:bg-app-hover">Write to support</a>}
        >
          {refusal?.code === 'record_linked' && refusal.message
            ? refusal.message
            : "Someone has already proved this business is theirs. If it's yours, write to us and a person will look into it."}
        </Notice>
      ) : noPhoneOnRecord ? (
        <Notice tone="warn" testId="claim-refusal-no-phone" action={<PrimaryButton onClick={onConfirm} disabled={busy}>Prove it another way</PrimaryButton>}>
          {result.source_label} has no phone on this record, so we can&apos;t text you a code. You can still prove it another way.
        </Notice>
      ) : (
        fastest && <ProofHint result={result} />
      )}

      {/* A refused draft (too many businesses today, an email or name the server won't take) has no other proof to try. */}
      {refusal && refusal.code !== 'record_linked' && <Notice tone="warn">{refusal.message}</Notice>}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        {!claimed && !mine && !noPhoneOnRecord && (
          <PrimaryButton onClick={onConfirm} disabled={busy} testId="claim-this-is-mine">
            {busy ? 'One moment…' : askName ? 'Yes, it’s this business' : 'This is my business'}
          </PrimaryButton>
        )}
        <SecondaryButton onClick={onNotMine} disabled={busy} testId="claim-not-mine">Not mine</SecondaryButton>
      </div>
    </div>
  );
}

function ProofHint({ result }: { result: FindResult }) {
  const fastest = result.available_proofs[0];
  let text = '';
  let phone = true;
  switch (fastest) {
    case 'registry_phone':
      text = `To prove it's yours, we'll text a code to the phone ${result.source_label} has on record. It takes about a minute.`;
      break;
    case 'catalog_phone':
      text = "To prove it's yours, we'll text a code to the phone on its listing. It takes about a minute.";
      break;
    case 'domain_email':
      phone = false;
      text = `To prove it's yours, we'll email a code to an address at ${result.website_domain || 'its website'}.`;
      break;
    case 'dns_txt':
      phone = false;
      text = `To prove it's yours, you add a short code to ${result.website_domain || 'its website'}.`;
      break;
    case 'mail_code':
      phone = false;
      text = "To prove it's yours, we mail a code to its address. It takes about a week.";
      break;
    default:
      phone = false;
      text = isFromWebsite(result)
        ? 'Next, look over the page we filled in. It gets the Verified mark later, once you upload your license or registration.'
        : "To prove it's yours, you upload its license or registration and a person at Pantopus checks it.";
  }
  const Icon = phone ? Smartphone : Mail;
  return (
    <div className="flex gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200" data-testid="claim-proof-hint">
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
