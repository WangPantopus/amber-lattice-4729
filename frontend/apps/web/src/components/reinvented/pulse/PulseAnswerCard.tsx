'use client';

import { Calendar, FileText, MapPin, Sparkles, Store, X } from 'lucide-react';

export interface PulseCitation {
  kind: 'post' | 'moment' | 'plan' | 'business' | 'listing';
  id: string;
  title: string;
  subtitle?: string | null;
  lat?: number | null;
  lng?: number | null;
  username?: string | null;
  business_user_id?: string | null;
  listing_id?: string | null;
}

export interface PulseAnswer {
  headline: string;
  summary: string;
  ai_generated: boolean;
  citations: PulseCitation[];
}

interface Props {
  query: string;
  answer: PulseAnswer;
  fallbackTime?: string | null;
  fallbackCount?: number;
  onCitation(citation: PulseCitation): void;
  onSwitchTime?(time: 'all'): void;
  onClear(): void;
}

function CitationIcon({ kind }: { kind: PulseCitation['kind'] }) {
  if (kind === 'plan') return <Calendar size={13} aria-hidden />;
  if (kind === 'business' || kind === 'listing') return <Store size={13} aria-hidden />;
  if (kind === 'moment') return <MapPin size={13} aria-hidden />;
  return <FileText size={13} aria-hidden />;
}

/**
 * Grounded neighborhood answer card for Pulse "Ask the map": shows a concise answer synthesized
 * strictly from visible items in view, clickable citations, and optional All-time recovery.
 */
export default function PulseAnswerCard({
  query,
  answer,
  fallbackTime,
  fallbackCount = 0,
  onCitation,
  onSwitchTime,
  onClear,
}: Props) {
  return (
    <section className="am-answer-card" aria-label={`Map answer for ${query}`}>
      <div className="am-answer-head">
        <span className="am-answer-badge">
          <Sparkles size={13} aria-hidden />
          {answer.ai_generated ? 'Pantopus AI' : 'In view'}
        </span>
        <button
          type="button"
          className="am-answer-close"
          aria-label="Clear map answer"
          onClick={onClear}
        >
          <X size={15} />
        </button>
      </div>
      <h3 className="am-answer-title">{answer.headline}</h3>
      <p className="am-answer-summary">{answer.summary}</p>
      {answer.citations.length > 0 && (
        <div className="am-answer-citations" role="list" aria-label="Sources in view">
          {answer.citations.map((c) => (
            <button
              key={`${c.kind}:${c.id}`}
              type="button"
              role="listitem"
              className="am-citation-chip"
              onClick={() => onCitation(c)}
            >
              <CitationIcon kind={c.kind} />
              <span className="am-citation-title">{c.title}</span>
              {c.subtitle && <span className="am-citation-sub">{c.subtitle}</span>}
            </button>
          ))}
        </div>
      )}
      {fallbackTime === 'all' && fallbackCount > 0 && onSwitchTime && (
        <button
          type="button"
          className="am-answer-recovery"
          onClick={() => onSwitchTime('all')}
        >
          {`Show ${fallbackCount} earlier ${fallbackCount === 1 ? 'match' : 'matches'} in All time`}
        </button>
      )}
    </section>
  );
}
