'use client';

import { useCallback } from 'react';
import type { MailItemV2 } from '@/types/mailbox';
import { useMailboxDrawers } from '@/lib/mailbox-queries';
import { useMe } from '@/lib/me';

export type Addressee = { name: string; line: string | null };

/**
 * Who a piece is addressed to, as on the envelope: its recipient's name, the
 * Home for Home mail, or you, and its Home's address line for Home mail (or
 * your own verified address). Also returns the mailbox's time zone for times and day headings.
 */
export default function useMailAddressee() {
  const { data: drawers } = useMailboxDrawers();
  const { data: me } = useMe();
  const meName = me?.name || [me?.firstName, me?.lastName].filter(Boolean).join(' ') || '';
  const homes = drawers?.homes;
  const ownAddress = homes?.find((home) => home.mail_access === 'open')?.address_line ?? null;
  const addressee = useCallback((item: MailItemV2): Addressee => {
    const home = item.recipient_home_id ? homes?.find((one) => one.home_id === item.recipient_home_id) : undefined;
    // Mail to the Home is everybody's there: it says the Home, not whoever is looking (as on the phones).
    const forTheHome = item.recipient_home_id && !item.recipient_user_id;
    return {
      name: item.recipient_name || (forTheHome ? home?.name || 'Current resident' : meName || 'Resident'),
      line: home?.address_line || ownAddress,
    };
  }, [meName, ownAddress, homes]);
  return { addressee, timeZone: drawers?.delivery?.time_zone, homes };
}
