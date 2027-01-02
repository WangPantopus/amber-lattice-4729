'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ImagePlus, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { dispatchErrorText, dispatchKeys, putDispatch, putRefusalDispatch } from '@/lib/dispatch';
import { usePhotoUploads } from './usePhotoUploads';

const MAX_PHOTOS = 6;

/**
 * The business doing the job (spec §5.2 status): On my way, then Job done with what was done and photos;
 * Something's wrong and Cancel where the server offers them. The customer confirms it after.
 */
export default function FulfillerActions({ value, businessId, onChanged }: {
  value: dispatch.DispatchDTO;
  /** The business acted for, when a team member answers. */
  businessId?: string | null;
  onChanged?: () => void;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [notes, setNotes] = useState('');
  const { photos, add: addPhotos, remove: removePhoto, upload, clear } = usePhotoUploads(MAX_PHOTOS);
  const fileInput = useRef<HTMLInputElement>(null);
  // A person who helps (a favor, paid help) isn't a business with a customer: the other one goes by their name.
  const helping = value.route_mode === 'favor' || value.route_mode === 'individual_paid';
  const them = helping ? value.customer?.name || 'They' : 'The customer';
  const actions = value.actions ?? {};

  const run = async (kind: string, call: () => Promise<{ dispatch: dispatch.DispatchDTO }>, done: string) => {
    setBusy(kind);
    try {
      putDispatch(queryClient, (await call()).dispatch, businessId);
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'jobs'] });
      toast.success(done);
      onChanged?.();
      return true;
    } catch (error) {
      putRefusalDispatch(queryClient, error, businessId);
      const e = apiError(error);
      toast.error(dispatchErrorText(e.code, e.message));
      void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id, businessId) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const reportDone = async () => {
    setBusy('done');
    let ids: string[] = [];
    try {
      // Each photo is uploaded once, even when Done is sent again after a failure.
      ids = await upload();
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(null);
      return;
    }
    const ok = await run('done', () => api.dispatch.setStatus(value.id, {
      status: 'reported_done',
      completion_proof: { notes: notes.trim() || null, ...(ids.length ? { media_file_ids: ids } : {}) },
    }, businessId), `Sent. ${them} confirms it next.`);
    if (ok) {
      setReporting(false);
      setNotes('');
      clear();
    }
  };
  // One tap: the job pauses and the team is told; the words go by the support link shown next.
  const attention = () => run('attention', () => api.dispatch.attention(value.id, businessId), 'The job is paused and the Pantopus team is told.');
  const cancel = async () => {
    if (!(await confirmStore.open({
      ...(helping
        ? { title: 'Can’t make it after all?', description: `${them} is told${value.route_mode === 'individual_paid' ? ', and the hold on their card is released' : ''}. No reason is asked.`, confirmLabel: 'I can’t make it', cancelLabel: 'I still can' }
        : { title: 'Cancel this job?', description: 'The customer is told, and any deposit goes back to them in full.', confirmLabel: 'Cancel the job', cancelLabel: 'Keep it' }),
      variant: 'destructive',
    }))) return;
    await run('cancel', () => api.dispatch.cancel(value.id, businessId), helping ? `${them} is told.` : 'Job cancelled.');
  };

  const supportUrl = value.status === 'needs_attention' ? value.attention?.support_url ?? null : null;
  const refund = async () => {
    if (!(await confirmStore.open({
      title: 'Give it all back?', description: `${them} gets the whole payment back.`, confirmLabel: 'Refund in full', cancelLabel: 'Back', variant: 'destructive',
    }))) return;
    await run('refund', () => api.dispatch.refund(value.id, businessId), 'The refund was sent to the bank.');
  };

  if (actions.refund && !actions.mark_in_motion && !actions.report_done && !actions.attention && !actions.cancel) {
    return (
      <button type="button" data-testid="dispatch.fulfiller.refund" disabled={!!busy} onClick={() => void refund()}
        className="min-h-[44px] w-full rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">Refund in full</button>
    );
  }
  if (!actions.mark_in_motion && !actions.report_done && !actions.attention && !actions.cancel) {
    return supportUrl ? <a href={supportUrl} target="_blank" rel="noreferrer noopener" data-testid="dispatch.fulfiller.support" className="text-sm font-semibold text-violet-700 hover:underline">Tell the Pantopus team what happened</a> : null;
  }
  return (
    <div className="space-y-2" data-testid="dispatch.fulfillerActions">
      {actions.mark_in_motion ? (
        <button type="button" data-testid="dispatch.start" disabled={!!busy}
          onClick={() => void run('start', () => api.dispatch.setStatus(value.id, { status: 'in_motion' }, businessId), `${them} knows you’re on your way.`)}
          className="min-h-[44px] w-full rounded-xl bg-violet-600 px-4 text-[15px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
          {busy === 'start' ? 'Sending…' : 'On my way'}
        </button>
      ) : null}
      {actions.report_done ? (
        <button type="button" data-testid="dispatch.reportDone" disabled={!!busy} onClick={() => setReporting(true)}
          className={`min-h-[44px] w-full rounded-xl px-4 text-[15px] font-semibold disabled:opacity-60 ${actions.mark_in_motion ? 'border border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:text-violet-300' : 'bg-violet-600 text-white hover:bg-violet-700'}`}>
          {helping ? 'It’s done' : 'Job done'}
        </button>
      ) : null}
      {actions.attention || actions.cancel ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          {actions.attention ? (
            <button type="button" data-testid="dispatch.fulfiller.attention" disabled={!!busy} onClick={() => void attention()}
              className="min-h-[44px] flex-1 rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
              Something’s wrong
            </button>
          ) : null}
          {actions.cancel ? (
            <button type="button" data-testid="dispatch.fulfiller.cancel" disabled={!!busy} onClick={() => void cancel()}
              className="min-h-[44px] flex-1 rounded-xl px-4 text-[15px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60 dark:hover:bg-red-950/30">
              {helping ? 'I can’t make it' : 'Cancel the job'}
            </button>
          ) : null}
        </div>
      ) : null}
      {actions.refund ? (
        <button type="button" data-testid="dispatch.fulfiller.refund" disabled={!!busy} onClick={() => void refund()}
          className="min-h-[40px] w-full text-center text-sm font-semibold text-app-text-secondary hover:text-app-text disabled:opacity-60">Refund in full</button>
      ) : null}
      {reporting ? (
        <BottomSheet open onClose={() => { if (!busy) setReporting(false); }} title={helping ? 'It’s done' : 'Job done'} subhead={`${them} sees this and confirms it.`}>
          <div className="space-y-3" data-testid="dispatch.reportDone.sheet">
            <label htmlFor="dispatch-done-notes" className="block text-sm font-semibold text-app-text">What was done</label>
            <textarea id="dispatch-done-notes" data-testid="dispatch.reportDone.notes" value={notes} maxLength={1000} rows={4} onChange={(event) => setNotes(event.target.value)}
              placeholder="Cleared all gutters and downspouts, flushed the drains"
              className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-base text-app-text placeholder:text-app-text-muted focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/30 md:text-sm" />
            {photos.length > 0 ? (
              <ul className="flex gap-2 overflow-x-auto" aria-label="Photos of the work">
                {photos.map((photo, index) => (
                  <li key={photo.key} className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-app-surface-sunken">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.preview} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
                    {!busy ? (
                      <button type="button" aria-label={`Remove photo ${index + 1}`}
                        onClick={() => removePhoto(photo.key)}
                        className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80">
                        <X aria-hidden className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {photos.length < MAX_PHOTOS ? (
              <>
                <button type="button" data-testid="dispatch.reportDone.photo" disabled={!!busy} onClick={() => fileInput.current?.click()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
                  <ImagePlus aria-hidden className="h-4 w-4" /> Add photos
                </button>
                <input ref={fileInput} type="file" accept="image/*" multiple hidden data-testid="dispatch.reportDone.photoInput"
                  onChange={(event) => { addPhotos(event.target.files); event.target.value = ''; }} />
              </>
            ) : null}
            <button type="button" data-testid="dispatch.reportDone.send" disabled={!!busy} onClick={() => void reportDone()}
              className="min-h-[44px] w-full rounded-xl bg-violet-600 px-4 text-[15px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
              {busy === 'done' ? 'Sending…' : helping ? `Send to ${them}` : 'Send to the customer'}
            </button>
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
}
