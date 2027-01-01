'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { chatFromHere } from '@/lib/chatReturn';
import { visitTerms } from './repeatOffer';

/**
 * On the booking of a quote's visit: what the accepted quote says about moving or canceling, in the business's words, and
 * the way to its conversation. The page's own buttons go by the booking's rules; this is what the two agreed beside them.
 */
export default function QuoteVisitTerms({ quoteId, roomId, businessName }: { quoteId: string; roomId: string | null; businessName: string }) {
  const router = useRouter();
  const quote = useQuery({ queryKey: ['quote-visit-terms', quoteId], queryFn: () => api.businessQuotes.getQuote(quoteId), retry: false });
  const said = visitTerms(quote.data?.note).terms?.find((term) => term.label === 'Moving or canceling')?.value;
  if (!said && !quote.isError) return null;
  return (
    <section aria-labelledby="quote-visit-terms" data-testid="quote-visit-terms" className="rounded-xl border border-app-border bg-app-surface px-3.5 py-3">
      <h2 id="quote-visit-terms" className="text-[13px] font-bold text-app-text">Moving or canceling</h2>
      {said ? (
        <>
          <p className="mt-0.5 text-[11.5px] leading-4 text-app-text-secondary">From the quote you accepted:</p>
          <p className="mt-1 whitespace-pre-wrap text-[13px] leading-[18px] text-app-text [overflow-wrap:anywhere]">{said}</p>
        </>
      ) : (
        <p role="alert" className="mt-0.5 text-[13px] leading-[18px] text-app-text">
          We couldn’t load what your quote says.{' '}
          <button type="button" onClick={() => void quote.refetch()} className="min-h-11 font-semibold text-primary-700">Try again</button>
        </p>
      )}
      {roomId && (
        <button type="button" onClick={() => router.push(chatFromHere(`/app/chat/${encodeURIComponent(roomId)}`))}
          className="mt-1 min-h-11 text-left text-[13px] font-semibold text-primary-700 [overflow-wrap:anywhere]">
          Ask {businessName} in your conversation
        </button>
      )}
    </section>
  );
}
