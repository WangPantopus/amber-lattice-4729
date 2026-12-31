'use client';

import { FOCUS } from '@/components/takenCareOf/parts';

/** Whether people can offer something of theirs for an item, and what its seller would like: in the form that lists it and the one that changes it. */
export default function TradesSwitch({ value, onChange }: { value: { on: boolean; wish: string }; onChange: (value: { on: boolean; wish: string }) => void }) {
  return (
    <div className="space-y-3" data-testid="listing.tradesSwitch">
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-app-border p-4 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-app-text">Open to trades</span>
          <span className="mt-0.5 block text-sm text-app-text-secondary">People can offer you something of theirs instead of money. You always choose.</span>
        </span>
        <input type="checkbox" role="switch" checked={value.on} onChange={(event) => onChange({ ...value, on: event.target.checked })} className="peer sr-only" />
        <span aria-hidden className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition ${value.on ? 'justify-end bg-primary-600' : 'justify-start bg-app-border-strong'}`}><span className="h-6 w-6 rounded-full bg-white shadow" /></span>
      </label>
      {value.on ? (
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-app-text-strong">What would you like? (optional)</span>
          <textarea value={value.wish} onChange={(event) => onChange({ ...value, wish: event.target.value })} maxLength={500} rows={2} placeholder="A sturdy stool, plants, kitchen things"
            className={`w-full rounded-lg border border-app-border bg-app-surface px-3 py-2.5 text-sm text-app-text placeholder:text-app-text-muted ${FOCUS}`} />
        </label>
      ) : null}
    </div>
  );
}
