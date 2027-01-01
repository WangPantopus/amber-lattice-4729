'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { chatItems } from '@pantopus/api';
import { itemIcon } from '../items/ItemCard';
import { ChatDialog, HomeChoice, ItemSearch, SmallForm, TimeField, firstTime, timeZone } from '../items/ItemPickers';
import type { ChatAttachDialogProps } from './registry';
import { useItemMenu } from './SendItem';

type Ask = chatItems.ChatAskKind;

/** What this person can be asked for, and the few words or the time a request takes. */
export default function AskFor({ open, onClose, target }: ChatAttachDialogProps) {
  const menu = useItemMenu(target, open);
  const [chosen, setChosen] = useState<Ask | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  if (!open) return null;

  const close = () => { setChosen(null); setValues({}); onClose(); };
  const send = (ask: Ask, fields: Record<string, string>) => {
    close();
    target.share({ text: ask.label, metadata: { ask: { type: ask.type, ...fields } } });
  };
  const choose = (ask: Ask) => {
    setValues(Object.fromEntries(ask.fields.filter((field) => field.kind === 'time').map((field) => [field.key, firstTime()])));
    setChosen(ask);
  };
  const submit = (ask: Ask) => send(ask, Object.fromEntries(ask.fields.map((field) => [field.key,
    field.kind === 'time' ? new Date(values[field.key]).toISOString() : values[field.key] || '']).concat(ask.fields.some((field) => field.kind === 'time') ? [['time_zone', timeZone()]] : [])));

  const plan = chosen?.fields.find((field) => field.kind === 'plan');
  const ready = Boolean(chosen?.fields.every((field) => field.optional || values[field.key]?.trim()));
  return (
    <ChatDialog title={chosen?.label ?? (target.otherName ? `Ask ${target.otherName}` : 'Ask for something')} onClose={close} onBack={chosen ? () => { setChosen(null); setValues({}); } : undefined}>
      {!chosen ? (
        menu.isPending ? <p className="px-5 py-10 text-center text-sm text-app-text-secondary" role="status">Loading…</p>
          : menu.isError ? <p className="px-5 py-10 text-center text-sm text-app-text-secondary">We couldn&rsquo;t load this. <button type="button" className="font-semibold text-primary-700 underline" onClick={() => { void menu.refetch(); }}>Try again</button></p>
            : !menu.data.ask.length ? <p className="px-5 py-10 text-center text-sm text-app-text-secondary">{menu.data.reason || 'There’s nothing to ask for in this chat.'}</p> : (
              <ul className="overflow-y-auto py-2">
                {menu.data.ask.map((ask) => {
                  const Icon = itemIcon(ask.icon);
                  return (
                    <li key={ask.type}>
                      <button type="button" onClick={() => choose(ask)} data-testid={`chat-ask-${ask.type}`} className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-app-hover">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700"><Icon className="h-5 w-5" aria-hidden /></span>
                        <span className="flex-1 text-sm font-medium text-app-text">{ask.label}</span>
                        <ChevronRight className="h-4 w-4 text-app-text-muted" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
      ) : plan ? (
        <ItemSearch roomId={target.roomId} kind="plan" toInvite pickLabel="Invite" placeholder="Search your plans" emptyText="Plans you host show here." onPick={(card) => send(chosen, { [plan.key]: card.id })} />
      ) : (
            <SmallForm submitLabel={chosen.submit || 'Send'} busy={false} ready={ready} onSubmit={() => submit(chosen)}>
              {chosen.about && <p className="text-sm text-app-text-secondary">{chosen.about}</p>}
              {chosen.fields.map((field) => (field.kind === 'home'
                ? <div key={field.key} className="-mx-5"><HomeChoice chosen={values[field.key] || ''} onPick={(id) => setValues((now) => ({ ...now, [field.key]: id }))} /></div>
                : field.kind === 'time' ? <TimeField key={field.key} label={field.label} value={values[field.key] || ''} onChange={(value) => setValues((now) => ({ ...now, [field.key]: value }))} />
                : (
                  <label key={field.key} className="block text-sm font-medium text-app-text">{field.label}
                    <input autoFocus required={!field.optional} maxLength={field.max} placeholder={field.placeholder} value={values[field.key] || ''}
                      onChange={(e) => setValues((now) => ({ ...now, [field.key]: e.target.value }))}
                      className="mt-1.5 block w-full rounded-xl border border-app-border-strong bg-app-surface px-3 py-2.5 text-base text-app-text focus:outline-none focus:ring-2 focus:ring-primary-500 sm:text-sm" />
                  </label>
                )))}
            </SmallForm>
      )}
    </ChatDialog>
  );
}
