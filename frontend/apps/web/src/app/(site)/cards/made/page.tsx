// ============================================================
// /cards/made — the cards made on this device, each with its link and the way to take it back. The phone apps' "Send a card"
// opens it (their sheet is their own, so /cards, which lists them under its stamps, isn't shown there). Only this device
// knows them: the page is empty anywhere else, and never indexed. Hidden unless cards are on.
// ============================================================

import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { CardsMadeHere } from '@/components/mailbox/cards/GuestCardMaker';
import { AllTheCards, PublicCardsTrouble, TablePage } from '@/components/mailbox/cards/PublicCards';
import styles from '@/components/mailbox/cards/PublicCards.module.css';
import { fetchPublicCardDesigns, inPhoneApp } from '@/lib/publicShare';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: { absolute: 'Cards you made here | Pantopus' }, robots: { index: false, follow: false } };

export async function generateViewport(): Promise<Viewport> {
  const cover = inPhoneApp((await headers()).get('user-agent')) ? ({ viewportFit: 'cover' } as const) : {};
  return { width: 'device-width', initialScale: 1, themeColor: '#171e2d', ...cover };
}

export default async function MadeCardsPage() {
  const { data, status } = await fetchPublicCardDesigns();
  if (status === 404) notFound();
  if (!data) return <PublicCardsTrouble />;
  return (
    <TablePage>
      <div className={styles.madePage}>
        <AllTheCards inviteCode={null} />
        <CardsMadeHere empty="No cards here yet. A card you make shows up here with its link, until 90 days after it can be opened." />
      </div>
    </TablePage>
  );
}
