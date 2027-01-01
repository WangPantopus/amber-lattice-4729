import type { businessQuotes } from '@pantopus/api';

/** The state's pill: the server's words, coloured by state (a state this client doesn't know is grey). */
export default function QuotePill({ card }: { card: businessQuotes.BusinessQuoteCard }) {
  const tone = card.state === 'sent' && card.viewer_role === 'customer' ? 'bg-amber-100 text-amber-800'
    : card.state === 'accepted' || card.state === 'done' ? 'bg-green-100 text-green-800'
      : 'bg-app-surface-sunken text-app-text-secondary';
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{card.label}</span>;
}
