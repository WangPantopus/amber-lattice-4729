'use client';

// The seller's instructions for an item that is posted: read back by the server as they stand on the screen, then turned on or
// changed exactly as they were shown. And the card that opens them, on the listing and in its list of offers.

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { dealItems, deals, privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH, useItemDeals } from '@/lib/takenCareOf';
import { DEAL_KEY } from '../keys';
import { InfoCard } from '../parts';
import { dealPath } from '../paths';
import { samePermission, useReadBack } from '../Permission';
import { NOT_CONFIRMED, NOT_LOADED, codeOf, hasRunOut, isRefusal, reasonOf } from '../words';
import { forgetSelling, sellDraft, sellTerms, sellWrong, takeSelling, type SellDraft } from './sell';
import SellForm from './SellForm';
import { INBOX_KEY, useInbox } from './useItems';

export default function SellSheet({ listingId, hidden = false, open, ruleId = null, start = null, onClose, onSaved }: {
  listingId: string; /** It is a private match, and `listingId` is its own id. */ hidden?: boolean; open: boolean; /** The one that is changed. */ ruleId?: string | null; /** What they chose while posting it, when it couldn't be turned on. */ start?: SellDraft | null; onClose: () => void; onSaved?: () => void;
}) {
  const client = useQueryClient();
  const [first, setFirst] = useState<{ title: string; zone: string | null; rule: { id: string; revision: number } | null } | null>(null);
  const [draft, setDraft] = useState<SellDraft | null>(null);
  const [lost, setLost] = useState<{ words: string; full: boolean } | null>(null);
  const [failure, setFailure] = useState<{ words: string; paused?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const [round, setRound] = useState(0);
  const preview = (terms: dealItems.SellerTerms, rule?: { id: string; revision: number } | null) => (hidden ? privateItems.previewSellPrivate(listingId, terms, rule) : dealItems.previewSell(listingId, terms, rule));
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setFirst(null); setLost(null); setFailure(null);
    (async () => {
      const read = await preview({});
      const id = ruleId ?? read.rule_id;
      const own = id ? await dealItems.getItemDeal(id) : null;
      const now = own?.role === 'seller' && own.state !== 'over' ? own : null;
      if (!current) return;
      setDraft(start ?? (now ? sellDraft(now.terms, true) : sellDraft(read.terms, false)));
      setFirst({ title: read.title, zone: read.terms.zone ?? null, rule: now ? { id: now.id, revision: now.revision } : null });
    })().catch((error) => {
      if (!current) return;
      if (codeOf(error) === 'DEALS_OFF') { void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] }); onClose(); } else setLost({ words: isRefusal(error) ? reasonOf(error) : NOT_LOADED, full: codeOf(error) === 'DEAL_LIMIT' });
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, listingId, ruleId, start, round]);
  const terms = first && draft ? sellTerms(draft, first.zone) : null;
  const readable = !!draft && !Object.keys(sellWrong(draft)).length;
  const back = useReadBack(open && terms && readable ? JSON.stringify([terms, first?.rule]) : null, () => preview(terms as dealItems.SellerTerms, first?.rule));
  /** Changed on another device: what is saved now, and the page behind says so too. */
  const showSaved = () => { void client.invalidateQueries({ queryKey: DEAL_KEY }); void client.invalidateQueries({ queryKey: INBOX_KEY }); setRound((n) => n + 1); };
  const save = async () => {
    if (!terms || !back.read?.card_id || !back.settled || working) return;
    setWorking(true); setFailure(null);
    try {
      const fresh = Date.parse(back.read.expires_at ?? '') > Date.now() + 60_000 ? back.read : await preview(terms, first?.rule);
      if (!fresh.card_id || !samePermission(back.read, fresh)) { back.again(); setFailure({ words: 'What I may do has changed. Read it once more.' }); return; }
      await deals.startDeal(fresh.card_id);
      forgetSelling();
      toast.success(`On. ${fresh.ends_line}`);
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      void client.invalidateQueries({ queryKey: INBOX_KEY });
      needsYouChanged(client);
      onSaved?.();
      onClose();
    } catch (error) {
      setFailure({ words: isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED, paused: ['PAUSED_ALL', 'DEAL_LIMIT'].includes(codeOf(error) ?? '') });
      // Ran out: read once more, with everything that was typed. Changed elsewhere: what is saved now.
      if (hasRunOut(error)) back.again(); else if (codeOf(error) === 'DEAL_CHANGED') showSaved();
    } finally {
      setWorking(false);
    }
  };
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} opened={!open ? null : {
      kind: 'other', name: first && draft ? 'sell' : 'loading', body: (id) => (first && draft ? (
        <SellForm id={id} title={first.title} hidden={hidden} draft={draft} onChange={(part) => { setFailure(null); setDraft((now) => (now ? { ...now, ...part } : now)); }} back={back} yes="Use these instructions" no={first.rule ? 'Leave it as it is' : 'Not now'}
          start={first.rule ? 'I’ll use the new instructions from now on.' : 'I’ll start now.'} working={working} failure={failure} onReload={showSaved} onYes={() => { void save(); }} onNo={onClose} />
      ) : (
        <div className="space-y-4 py-2">
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Sell with Pantopus</h2>
          {lost ? <InfoCard tone="plain" title={lost.words} status testId="sell.lost">{lost.full ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : <button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button>}</InfoCard> : <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p>}
        </div>
      )),
    }} />
  );
}

/** On the seller's own listing and in its list of offers: the way in, or what runs now. */
export function SellCard({ listingId, className = '' }: { listingId: string; className?: string }) {
  const on = useItemDeals().on;
  const inbox = useInbox(listingId, on).data;
  const [kept] = useState(() => takeSelling(listingId));
  const [open, setOpen] = useState(!!kept);
  if (!on || !inbox || !['active', 'pending_pickup'].includes(inbox.status)) return null;
  const deal = inbox.deal && inbox.deal.state !== 'over' ? inbox.deal : null;
  // Something free has no minimum to keep.
  if (!deal && (inbox.status !== 'active' || !inbox.asking_line)) return null;
  return (
    <div className={className}>
      {deal ? <InfoCard title={deal.state === 'on' ? 'Pantopus handles your offers' : 'Paused: Pantopus handles your offers'} line="See what it does, change it or stop it." href={dealPath(deal.id)} testId="sell.running" />
        : <InfoCard title="Sell with Pantopus" line={kept ? 'Your listing is posted. Look at your instructions once more.' : 'Set a private minimum and let me compare offers. You accept.'} onPress={() => setOpen(true)} testId="sell.card" />}
      <SellSheet listingId={listingId} open={open} start={kept} onClose={() => setOpen(false)} />
    </div>
  );
}
