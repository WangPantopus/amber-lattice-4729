'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { Audience, PostType } from '@pantopus/api';
import type { IntentDef } from './IntentSelector';

interface Props {
  audience: Audience;
  /** Who it is for, as the pill says it ("People near you", "People near Harbor Park"). */
  audienceLabel: string;
  /** Empty while the person's identities load: no pill then. */
  audiences: { value: Audience; label: string; icon: LucideIcon }[];
  onAudience: (audience: Audience) => void;
  kind: IntentDef;
  kinds: IntentDef[];
  nameOf: (kind: IntentDef) => string;
  onKind: (kind: PostType) => void;
}

/** The short Post's two choices: who sees it and what kind it is, each a pill over its own few options. */
export default function ShortPostChoices({ audience, audienceLabel, audiences, onAudience, kind, kinds, nameOf, onKind }: Props) {
  const [open, setOpen] = useState<'audience' | 'kind' | null>(null);
  const pill = (which: 'audience' | 'kind', name: string, icon: ReactNode, label: string) => (
    <button
      type="button"
      aria-expanded={open === which}
      aria-label={`${name}: ${label}. Change`}
      data-testid={`short-post-${which}`}
      onClick={() => setOpen((now) => (now === which ? null : which))}
      className={`inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition ${
        open === which ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-app bg-surface text-app hover:bg-surface-raised'
      }`}
    >
      {icon}
      <span className="truncate">{label}</span>
      <ChevronDown className={`h-3.5 w-3.5 flex-shrink-0 transition ${open === which ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
  );
  const option = (key: string, isOn: boolean, icon: ReactNode, label: string, choose: () => void) => (
    <li key={key}>
      <button
        type="button"
        aria-pressed={isOn}
        onClick={() => { choose(); setOpen(null); }}
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition ${
          isOn ? 'border-primary-600 bg-primary-600 text-white' : 'border-app bg-surface text-app hover:bg-surface-raised'
        }`}
      >
        {icon} {label}
      </button>
    </li>
  );
  const Icon = audiences.find((a) => a.value === audience)?.icon;
  return (
    <div className="space-y-2 px-4 pb-3">
      <div className="flex flex-wrap gap-2">
        {audiences.length > 0 && pill('audience', 'Who sees it', Icon ? <Icon className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" /> : null, audienceLabel)}
        {pill('kind', 'Kind of post', <span className="flex-shrink-0" aria-hidden="true">{kind.icon}</span>, nameOf(kind))}
      </div>
      {open && (
        <div className="rounded-xl bg-surface-muted p-2">
          <p id="short-post-choice" className="px-1 pb-1.5 text-xs font-semibold text-app-secondary">
            {open === 'audience' ? 'Who sees it' : 'Kind of post'}
          </p>
          <ul className="flex flex-wrap gap-2" aria-labelledby="short-post-choice">
            {open === 'audience'
              ? audiences.map((a) => option(a.value, a.value === audience, <a.icon className="h-3.5 w-3.5" aria-hidden="true" />, a.label, () => onAudience(a.value)))
              : kinds.map((k) => option(k.key, k.key === kind.key, <span aria-hidden="true">{k.icon}</span>, nameOf(k), () => onKind(k.key)))}
          </ul>
        </div>
      )}
    </div>
  );
}
