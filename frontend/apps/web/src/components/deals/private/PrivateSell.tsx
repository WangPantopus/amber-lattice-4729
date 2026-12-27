'use client';

// "Sell with Pantopus" on a private match (contract 08, section 8): it compares the offers and says which it would take. Negotiating and the automatic yes aren't
// offered there, and the server says why.

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { privateItems } from '@pantopus/api';
import { useDealPrivate, useItemDeals } from '@/lib/takenCareOf';
import SellSheet from '../items/SellSheet';
import { InfoCard } from '../parts';
import { dealPath } from '../paths';
import { PRIVATE_KEY } from './usePrivate';

export default function PrivateSell({ id }: { id: string }) {
  const [deals, hidden] = [useItemDeals().on, useDealPrivate().on];
  const read = useQuery({ queryKey: [...PRIVATE_KEY, 'inbox', id], queryFn: () => privateItems.getPrivateInbox(id), enabled: deals && hidden, staleTime: 0, retry: false });
  const [open, setOpen] = useState(false);
  const inbox = read.data;
  // Something free has no prices to compare.
  if (!deals || !hidden || !inbox?.asking_line || /^free/i.test(inbox.asking_line)) return null;
  const deal = inbox.deal && inbox.deal.state !== 'over' ? inbox.deal : null;
  return (
    <>
      {deal ? <InfoCard title={deal.state === 'on' ? 'Pantopus compares your offers' : 'Paused: Pantopus compares your offers'} line={inbox.recommendation?.line ?? inbox.no_pick ?? 'See what it does, change it or stop it.'} href={dealPath(deal.id)} testId="privateSell.running" />
        : <InfoCard title="Sell with Pantopus" line="Set a private minimum and let me compare offers. You accept." onPress={() => setOpen(true)} testId="privateSell.card" />}
      <SellSheet listingId={id} hidden open={open} onClose={() => setOpen(false)} onSaved={() => { void read.refetch(); }} />
    </>
  );
}
