import Link from 'next/link';
import { ChevronRight, Landmark } from 'lucide-react';
import { placeHomeQuery } from '@/components/archetypes/place';
import { TAX_APPEAL_PATH, TAX_APPEAL_TAGLINE, TAX_APPEAL_TITLE } from './words';

/** The way into Tax appeal on Place and its Money page (founder, 2026-12-26: a button people see at once). `homeId`: null for the default home. */
export default function TaxAppealButton({ homeId, className = '' }: { homeId: string | null; className?: string }) {
  return (
    <Link
      href={`${TAX_APPEAL_PATH}${placeHomeQuery(homeId)}`}
      data-testid="place.taxAppeal"
      className={`flex items-center gap-3 rounded-2xl border border-app-home/30 bg-app-home-bg p-4 shadow-sm transition hover:border-app-home/60 ${className}`}
    >
      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-app-home text-white">
        <Landmark size={22} strokeWidth={2} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold -tracking-[0.01em] text-app-text">{TAX_APPEAL_TITLE}</span>
        <span className="mt-0.5 block text-[13.5px] font-medium leading-[18px] text-app-text-strong">{TAX_APPEAL_TAGLINE}</span>
      </span>
      <ChevronRight size={20} strokeWidth={2.25} className="shrink-0 text-app-home" aria-hidden />
    </Link>
  );
}
