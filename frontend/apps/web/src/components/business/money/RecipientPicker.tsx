'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import * as api from '@pantopus/api';
import type { InvoiceRecipient } from '@pantopus/api';
import { chosenUsername, usernameHandle } from '@pantopus/utils';

const RELATION_LABELS: Record<string, string> = {
  invoiced: 'Invoiced before',
  booked: 'Booked with you',
  hired: 'Hired you',
  messaged: 'Messaged you',
  connection: 'Your connection',
  customer: 'Your customer',
};

export function RecipientAvatar({ person }: { person: InvoiceRecipient }) {
  if (person.profile_picture_url) {
    return <Image src={person.profile_picture_url} alt="" width={32} height={32} sizes="32px" quality={75} className="w-8 h-8 rounded-full object-cover flex-shrink-0" />;
  }
  return (
    <div className="w-8 h-8 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0" aria-hidden>
      <span className="text-xs font-bold text-violet-700">{(person.name || chosenUsername(person.username) || '?').charAt(0).toUpperCase()}</span>
    </div>
  );
}

/**
 * Who it is for, picked from the people the business already knows: an invoice's recipient, or the person a quote from
 * the business's Home goes to. Matches as the owner types; with nothing typed, the most recent ones.
 */
export default function RecipientPicker({ businessId, inputId, query, onQuery, onPick, noOne }: {
  businessId: string;
  inputId: string;
  query: string;
  onQuery: (query: string) => void;
  onPick: (person: InvoiceRecipient) => void;
  /** What it says when nobody matches: who can be picked at all. */
  noOne: string;
}) {
  const [options, setOptions] = useState<InvoiceRecipient[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    // The previous matches stay until new ones arrive, so typing doesn't blank the list on every key.
    setLoading(true); setError(null);
    const timer = setTimeout(() => {
      api.businesses.getInvoiceRecipients(businessId, query.trim() || undefined)
        .then((res) => {
          if (!current) return;
          if (!Array.isArray(res.people)) throw new Error('Could not load recipients. Please retry.');
          setOptions(res.people);
        })
        .catch((err: unknown) => {
          if (!current) return;
          setOptions([]);
          setError(err instanceof Error ? err.message : 'Could not load recipients. Please retry.');
        })
        .finally(() => { if (current) setLoading(false); });
    }, query ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [businessId, query, retry]);

  return (
    <>
      <input autoCorrect="off" id={inputId} type="text" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search people you know"
        autoComplete="off"
        className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500" />
      <div className="mt-1 max-h-48 overflow-y-auto border border-app-border-subtle rounded-lg divide-y divide-app-border-subtle">
        {error ? (
          <div role="alert" className="px-3 py-2">
            <p className="text-xs text-red-600">{error}</p>
            <button type="button" onClick={() => setRetry((value) => value + 1)} className="text-xs text-violet-600 font-medium mt-2 hover:underline">Retry recipient search</button>
          </div>
        ) : options.length === 0 ? (
          <p className="px-3 py-2 text-xs text-app-text-muted">{loading ? 'Searching…' : noOne}</p>
        ) : options.map((person) => (
          <button key={person.id} type="button" onClick={() => onPick(person)}
            className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-app-hover transition">
            <RecipientAvatar person={person} />
            <div className="flex-1 min-w-0">
              <p className="text-sm text-app-text truncate">{person.name}</p>
              <p className="text-xs text-app-text-muted truncate">{[usernameHandle(person.username), RELATION_LABELS[person.relation]].filter(Boolean).join(' · ')}</p>
            </div>
          </button>
        ))}
      </div>
    </>
  );
}
