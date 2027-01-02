'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Camera } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { orderProblem } from '@/components/storefront/storeWords';

export type SealSaid = 'unbroken' | 'broken';
const UNSURE = 'We couldn’t tell if that went through. Send it again: it only counts once.';
/** The server read it and said no; after anything else it may have gone through all the same. */
export const isPlainNo = (status: number | undefined) => status !== undefined && status >= 400 && status < 500 && status !== 408;
const MOST_BYTES = 15 * 1024 * 1024;
const second = 'min-h-11 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
const go = 'min-h-11 flex-1 basis-40 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';

/** A photo from this device: on a phone the browser offers its camera first. It is shown here alone until it is sent. */
export function Choose({ file, busy, label, onFile }: { file: File | null; busy: boolean; label: string; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  /** A photo this browser can't draw (HEIC, mostly): the server takes it all the same. */
  const [undrawn, setUndrawn] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    setUndrawn(false);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div>
      <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={label} tabIndex={-1} data-testid="photo-file"
        onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ''; if (!next) return; if (next.size > MOST_BYTES) { setProblem('This photo is too large. Choose one under 15 MB.'); return; } setProblem(''); onFile(next); }} />
      {file && undrawn && <p className="mb-3 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="photo-undrawn">Your photo is ready to send. This browser can’t show it.</p>}
      {file && preview && !undrawn && (
        // eslint-disable-next-line @next/next/no-img-element -- a file of this device
        <img src={preview} alt="Your photo" onError={() => setUndrawn(true)} className="mx-auto mb-3 max-h-64 w-auto max-w-full rounded-xl" />
      )}
      <button type="button" disabled={busy} onClick={() => input.current?.click()} data-testid="photo-choose" className={`${second} inline-flex w-full items-center justify-center gap-2`}><Camera className="h-4 w-4 text-violet-700" aria-hidden /> {file ? 'Use another photo' : label}</button>
      {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
    </div>
  );
}

/** At the door: how the seal is. Broken is no failure; it is written down. */
export function SealQuestion({ number, said, busy, customer, onSay }: { number: string; said: SealSaid | null; busy: boolean; customer: string; onSay: (said: SealSaid) => void }) {
  const id = useId();
  return (
    <fieldset disabled={busy} className="mt-4" data-testid="seal-question">
      <legend className="mb-2 font-bold text-app-text">Is seal {number} unbroken?</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {([['unbroken', 'Yes, it is unbroken'], ['broken', 'No, it is broken']] as const).map(([key, label]) => (
          <label key={key} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 text-sm font-semibold text-app-text has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet-600 ${said === key ? 'border-violet-600 bg-violet-50' : 'border-app-border'}`}>
            <input type="radio" name={id} checked={said === key} onChange={() => onSay(key)} className="h-4 w-4 accent-violet-600" data-testid={`seal-${key}`} /> {label}
          </label>
        ))}
      </div>
      <p className="mt-2 text-sm text-app-text-secondary">It is written down either way, and {customer} reads it.</p>
    </fieldset>
  );
}

function Foot({ busy, children, onClose }: { busy: boolean; children: ReactNode; onClose: () => void }) {
  return <div className="flex gap-3"><button type="button" disabled={busy} onClick={onClose} className={`${second} flex-1`}>Not yet</button>{children}</div>;
}

/** "I left it at the door": the photo first, then that it is delivered. */
export function DoorSheet({ businessId, order, rev, onSent, onRefused, onClose }: {
  businessId: string;
  order: QueueOrder;
  /** The order's step when this was asked. */
  rev: number;
  /** The server has the photo: it is said to be delivered with it. */
  onSent: (seal?: SealSaid) => Promise<void>;
  /** It moved on: how, in the server's words. */
  onRefused: (words: string) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [said, setSaid] = useState<SealSaid | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const request = useRef('');
  const customer = order.customer.first_name || 'Your customer';
  const [toCheck] = useState(order.delivery?.seal?.check ? order.delivery.seal.number : null);
  const send = async () => {
    if (!file || busy) return;
    setBusy(true);
    setProblem('');
    try {
      await storefrontOrders.sendDeliveryPhoto(businessId, order.id, file, { client_request_id: request.current, seen: rev });
      await onSent(said ?? undefined);
      // Still here: only the step after it didn't go through. The very same photo is sent again, and kept once.
      setBusy(false);
    } catch (error) {
      const now = orderProblem(error);
      if (now.status === 409) { onRefused(now.text); return; }
      setProblem(isPlainNo(now.status) ? now.text : UNSURE);
      setBusy(false);
    }
  };
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title="Left at the door" subhead={`Take a photo of ${order.order_number} at the door. ${customer} gets it with the time you send it.`}
      footer={<Foot busy={busy} onClose={onClose}><button type="button" disabled={busy || !file || (toCheck !== null && !said)} onClick={() => void send()} data-testid="door-send" className={go}>{busy ? 'Sending…' : 'Mark as delivered'}</button></Foot>}>
      <Choose file={file} busy={busy} label="Take a photo at the door" onFile={(next) => { request.current = crypto.randomUUID(); setFile(next); setProblem(''); }} />
      {toCheck !== null && <SealQuestion number={toCheck} said={said} busy={busy} customer={customer} onSay={setSaid} />}
      {problem && <p role="alert" className="mt-3 text-sm text-red-600">{problem}</p>}
    </BottomSheet>
  );
}

/** Before it leaves, at a shop that seals: a photo of it while it is still open, and the number on the seal it is closed with. */
export function SealSheet({ businessId, order, rev, onLook, onDone, onRefused, onClose }: { businessId: string; order: QueueOrder; rev: number; /** Reads the order as it is now: a colleague may have sealed it. */ onLook: () => void; onDone: (order: QueueOrder) => void; onRefused: (words: string) => void; onClose: () => void }) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  /** As it was typed; it counts in capitals, without spaces. */
  const [typed, setTyped] = useState('');
  const number = typed.toUpperCase().replace(/\s+/g, '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** One request for one photo with one number. */
  const request = useRef('');
  const leftOut = order.delivery?.left_out.length ?? 0;
  const [seenLeftOut] = useState(leftOut);
  const customer = order.customer.first_name || 'Your customer';
  // Something was left out meanwhile: this photo isn't of what is in it now.
  // Or a colleague sealed it: their photo of what is in it stands, unless somebody seals it again on purpose.
  const sealedAt = order.delivery?.seal?.at;
  const [seenSeal] = useState(sealedAt);
  const behind = (leftOut !== seenLeftOut || sealedAt !== seenSeal) && !busy;
  useEffect(() => {
    if (!behind) return;
    // Their own, whose answer was lost.
    if (sealedAt !== seenSeal && order.delivery?.seal?.number === number) onDone(order); else onRefused(`${order.order_number} just changed. Look at it again.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [behind]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(onLook, []);
  const send = async () => {
    if (!file || !number || busy) return;
    setBusy(true);
    setProblem('');
    try {
      onDone((await storefrontOrders.sendDeliverySeal(businessId, order.id, file, { client_request_id: request.current, seen: rev, seen_left_out: seenLeftOut, seen_seal: seenSeal ?? null, number })).order);
    } catch (error) {
      const now = orderProblem(error);
      if ((error as { data?: { code?: string } } | null)?.data?.code === 'DELIVERY_MOVED_ON') { onRefused(now.text); return; }
      setProblem(isPlainNo(now.status) ? now.text : UNSURE);
      setBusy(false);
    }
  };
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={`Seal ${order.order_number}`} subhead="Everything in it should show on the photo. Then close it, and type the number on the seal."
      footer={<Foot busy={busy} onClose={onClose}><button type="submit" form={`${id}-form`} disabled={busy || !file || !number} data-testid="seal-send" className={go}>{busy ? 'Saving…' : 'Save the seal'}</button></Foot>}>
      <Choose file={file} busy={busy} label="Take a photo of what’s in it" onFile={(next) => { request.current = crypto.randomUUID(); setFile(next); setProblem(''); }} />
      <form id={`${id}-form`} noValidate className="mt-4" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <label htmlFor={`${id}-number`} className="mb-1 block text-sm font-semibold text-app-text">Number on the seal</label>
        <input id={`${id}-number`} value={typed} readOnly={busy} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="As it is on the seal" data-testid="seal-number" aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => { request.current = crypto.randomUUID(); setTyped(event.target.value); setProblem(''); }}
          className="h-11 w-full uppercase placeholder:normal-case rounded-xl border border-app-border-strong bg-app-surface px-3 text-base text-app-text focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30 sm:text-sm" />
        <p className="mt-2 text-sm text-app-text-secondary">{customer} sees the photo and the number once it is delivered.</p>
        {problem && <p id={`${id}-problem`} role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      </form>
    </BottomSheet>
  );
}
