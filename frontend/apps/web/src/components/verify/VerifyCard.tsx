'use client';

// Both people have to be known, who they are and where they live, before Pantopus books anybody or says yes for anybody by itself. In the place of what can't be chosen yet: two rows, and
// one button for the next step, which leads back here afterwards. The words are the server's.

import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import type { deals, identityCheck } from '@pantopus/api';
import { FILLED_BUTTON } from '@/components/takenCareOf/parts';
import { useMe } from '@/lib/me';
import { IDENTITY_PATH, keepWayBack } from './wayBack';

const STEPS: Record<string, (homeId: string | null | undefined) => string> = {
  add_home: () => '/app/homes/new',
  verify_home: (homeId) => `/app/place?verify=1${homeId ? `&home=${encodeURIComponent(homeId)}` : ''}`,
  verify_identity: () => IDENTITY_PATH,
  edit_name: () => `/app/profile/edit?then=identity-check`,
};

export function NeedRows({ needs }: { needs: identityCheck.VerifyNeed[] }) {
  return (
    <ul className="divide-y divide-app-border-subtle rounded-xl border border-app-border bg-app-surface">
      {needs.map((need) => {
        const done = need.state === 'done';
        return (
          <li key={need.kind} className="px-3.5 py-2.5" data-testid={`verify.${need.kind}`} data-state={need.state}>
            <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
              <span className="text-[15px] text-app-text">{need.title}</span>
              <span className={`inline-flex items-center gap-1.5 text-[15px] font-semibold ${done ? 'text-app-success' : 'text-app-text'}`}>{done ? <Check aria-hidden className="h-4 w-4" strokeWidth={2.75} /> : null}{need.mark}</span>
            </span>
            {need.line ? <span className="mt-0.5 block text-[14px] leading-5 text-app-text-secondary [overflow-wrap:anywhere]">{need.line}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** `back`: the page it stands on, as they come back to it. `onLeave`: keeps what they had typed there. */
export default function VerifyCard({ blocked, title, back, chosen = false, onLeave }: { blocked: deals.Blocked; /** What it is about, where that doesn't stand above it. */ title?: string; back: string; /** It was chosen all the same. */ chosen?: boolean; onLeave?: () => void }) {
  const router = useRouter();
  const me = useMe().data?.id ?? null;
  const needs = blocked.needs ?? [];
  const next = needs.map((need) => need.button).find((button) => button && STEPS[button.action]) ?? null;
  const go = () => {
    if (!next) return;
    onLeave?.();
    if (me) keepWayBack(me, back);
    router.push(STEPS[next.action](next.home_id));
  };
  return (
    <section aria-label={title ?? 'Getting verified'} className={`space-y-3 rounded-xl border-2 p-3.5 ${chosen ? 'border-amber-300 bg-amber-50 dark:bg-amber-900/20' : 'border-app-border bg-app-surface'}`} data-testid="verifyCard" {...(chosen ? { 'data-problem': true } : {})}>
      {title ? <h3 className="text-[15px] font-semibold leading-5 text-app-text">{title}</h3> : null}
      <p className="text-[15px] leading-6 text-app-text">{blocked.line}</p>
      <NeedRows needs={needs} />
      {next ? <button type="button" onClick={go} className={`w-full ${FILLED_BUTTON}`} data-testid="verifyCard.next">{next.label}</button> : null}
    </section>
  );
}
