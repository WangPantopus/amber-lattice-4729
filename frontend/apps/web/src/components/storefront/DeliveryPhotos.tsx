'use client';

// The photo an order was left at the door with, and the photo of what was packed with its seal: for its buyer and for the shop. What is said of
// them stands on the order; the photo comes on a tap, by a link that ends after ten minutes, and nothing of it is kept. Only the buyer sees where
// a photo was taken, on Pantopus's own map. It says what is seen, and nothing about anybody.

import { useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { Camera, ChevronRight, MapPin, Package, type LucideIcon } from 'lucide-react';
import type { DeliveryPhoto, DeliveryProof, DeliverySeal, DeliverySealPhoto } from '@pantopus/api/endpoints/storefrontOrders';
import { MapSkeleton } from '@/components/map/MapSkeleton';
import BottomSheet from '@/components/ui/BottomSheet';
import { clockTime, orderProblem } from './storeWords';

// Not the maps that keep their tiles for offline: these would say where somebody lives, in this browser's storage.
const MapPreview = dynamic(() => import('@/components/business/MapPreview'), { ssr: false, loading: () => <MapSkeleton /> });

/** The shop's clock on the shop's ticket; this browser's without it. */
type Zone = string | null | undefined;
const link = 'min-h-11 text-left text-sm font-semibold text-violet-700 hover:underline';

function Row({ icon: Icon, title, line, testId, onOpen }: { icon: LucideIcon; title: string; line: string; testId: string; onOpen?: () => void }) {
  const inside = (
    <>
      <Icon className="h-5 w-5 shrink-0 text-app-business" aria-hidden />
      <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold text-app-text">{title}</span>{line && <span className="block text-sm text-app-text-secondary">{line}</span>}</span>
    </>
  );
  // Erased with the address: only what was said is left.
  if (!onOpen) return <div className="flex min-h-12 items-center gap-3" data-testid={testId}>{inside}</div>;
  return <button type="button" onClick={onOpen} aria-haspopup="dialog" data-testid={testId} className="-mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 text-left hover:bg-app-hover">{inside}<ChevronRight className="h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden /></button>;
}

/** Read each time it opens, and gone as it closes. */
function PhotoSheet<Photo>({ title, load, onClose, children }: { title: string; load: () => Promise<Photo>; onClose: () => void; children: (photo: Photo) => ReactNode }) {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let over = false;
    load().then((now) => { if (!over) setPhoto(now); }, (error) => { if (!over) setProblem(orderProblem(error).text); });
    return () => { over = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tries]);
  return (
    <BottomSheet open overTable tall onClose={onClose} title={title}>
      {photo ? <div className="space-y-4 pb-2">{children(photo)}</div>
        : problem ? <div className="py-2"><p role="alert" className="text-sm text-red-600">{problem}</p><button type="button" className={link} onClick={() => { setProblem(''); setTries(tries + 1); }}>Try again</button></div>
          : <div className="h-72 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Opening the photo" />}
    </BottomSheet>
  );
}

function Picture({ url, alt }: { url: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <p role="alert" className="text-sm text-app-text-secondary">The photo couldn’t be loaded. Close this and open it again.</p>;
  // eslint-disable-next-line @next/next/no-img-element -- a private link that ends: nothing may keep or resize it
  return <img src={url} alt={alt} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="mx-auto max-h-[60dvh] w-auto max-w-full rounded-xl" />;
}

const taken = (proof: DeliveryProof, zone: Zone) => { const at = clockTime(proof.taken_at ?? proof.at, new Date(), zone); return at ? `${proof.source === 'camera' ? 'Taken' : 'Uploaded'} at ${at}` : ''; };

export function DoorPhotoRow({ proof, zone, load, testId }: { proof: DeliveryProof; zone?: Zone; load: () => Promise<DeliveryPhoto>; testId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Row icon={Camera} title="Photo at the door" line={[taken(proof, zone), proof.near_text].filter(Boolean).join(' · ')} testId={testId} onOpen={() => setOpen(true)} />
      {open && (
        <PhotoSheet title="Photo at the door" load={load} onClose={() => setOpen(false)}>
          {(photo) => (
            <>
              <Picture url={photo.photo_url} alt="The order at the door" />
              <div className="text-sm text-app-text" data-testid="door-photo-said">
                <p>{taken(photo, zone)}{photo.taken_at && ', by the phone’s clock'}</p>
                {photo.taken_at && <p>It had no connection. Pantopus got it at {clockTime(photo.at, new Date(), zone)}.</p>}
                {photo.near_text && <p>{photo.near_text}</p>}
              </div>
              {photo.place && (
                <div data-testid="door-photo-map">
                  <div className="isolate"><MapPreview lat={photo.place.latitude} lng={photo.place.longitude} className="h-56 border border-app-border" /></div>
                  <p className="mt-2 flex items-start gap-2 text-sm text-app-text-secondary"><MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Where it was taken. Only you see this. The shop doesn’t.</p>
                </div>
              )}
            </>
          )}
        </PhotoSheet>
      )}
    </>
  );
}

export function SealRow({ seal, stands = true, zone, load, door, waits = false, testId }: {
  seal: DeliverySeal;
  /** False: something was left out since. */
  stands?: boolean;
  zone?: Zone;
  load: () => Promise<DeliverySealPhoto>;
  /** The photo at the door, beside it where the shop reads a report. */
  door?: ReactNode;
  /** Their request for the money back still waits, and this person may answer it. */
  waits?: boolean;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const sealed = (at: string) => { const time = clockTime(at, new Date(), zone); return time ? `Sealed at ${time}` : ''; };
  return (
    <>
      <Row icon={Package} title={`Seal ${seal.number}`} line={seal.said_text ?? (stands ? sealed(seal.at) : 'Something was left out since')} testId={testId} onOpen={seal.has_photo ? () => setOpen(true) : undefined} />
      {open && (
        <PhotoSheet title="Packed and sealed" load={load} onClose={() => setOpen(false)}>
          {(photo) => (
            <>
              {photo.report && (
                <section className="rounded-xl border border-app-border p-3 text-sm text-app-text" data-testid="missing-report">
                  <h3 className="font-bold">Reported missing{clockTime(photo.report.at, new Date(), zone) && ` at ${clockTime(photo.report.at, new Date(), zone)}`}</h3>
                  {/* Their words begin with the items. */}
                  {!photo.report.words && <ul>{photo.report.items.map((item) => <li key={item.line_id}>{item.quantity} × {item.name}</li>)}</ul>}
                  {photo.report.words && <p className="mt-1 break-words text-app-text-secondary">“{photo.report.words}”</p>}
                  <p className="mt-1 text-app-text-secondary">{!photo.report.asks_money ? 'They told you, and asked for nothing.' : waits ? 'They ask for the money back. You answer that on the order.' : 'They asked for the money back.'}</p>
                  {photo.counts && <div className="mt-2 space-y-1 border-t border-app-border-subtle pt-2 text-app-text-secondary" data-testid="missing-counts">{[photo.counts.by?.text, photo.counts.customer?.text, photo.counts.note].filter(Boolean).map((text) => <p key={text}>{text}</p>)}</div>}
                </section>
              )}
              {photo.photo_url && <Picture url={photo.photo_url} alt="What was packed" />}
              <div className="text-sm text-app-text" data-testid="seal-said">
                <p className="font-bold">Seal {photo.number}</p>
                <p>{sealed(photo.at)}{photo.sealed_by && ` by ${photo.sealed_by}`}</p>
                {photo.said_text && <p>{photo.said_text} at the door.</p>}
              </div>
              {door && <div className="border-t border-app-border-subtle pt-2">{door}</div>}
            </>
          )}
        </PhotoSheet>
      )}
    </>
  );
}
