'use client';

import Link from 'next/link';
import { downloadIcs } from '@/components/hub/around-you/calendar';
import { withRef } from './cardLinks';
import { backIn, backOn } from './cardSearch';
import styles from './PublicCards.module.css';

/**
 * A day's cards between its seasons: a reminder for the person's own calendar, made on this device, and the way to a card
 * that can be sent today. `yearly`: the day never moves, so the reminder comes back every year.
 */
export default function CardAway({ plural, slug, day, lead, yearly, inviteCode }: {
  plural: string; slug: string; day: string; lead?: number; yearly: boolean; inviteCode: string | null;
}) {
  const remind = () => {
    const on = backOn(day, lead);
    const start = `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, '0')}-${String(on.getDate()).padStart(2, '0')}`;
    downloadIcs({ title: `Send your ${plural}`, detail: 'Pick one, write on it and send its link.', url: `${window.location.origin}/cards/${slug}`,
      starts_at: `${start}T12:00:00Z`, ends_at: null, all_day: true, timezone: 'UTC', yearly }, `cards-${slug}`);
  };
  return (
    <div className={styles.awayActions}>
      <button type="button" className={styles.primary} onClick={remind} data-testid="cardAwayRemind">Remind me in {backIn(day, lead)}</button>
      <Link href={withRef('/cards', inviteCode)} className={styles.secondary} data-testid="cardAwayOthers">Send a card for any day</Link>
    </div>
  );
}
