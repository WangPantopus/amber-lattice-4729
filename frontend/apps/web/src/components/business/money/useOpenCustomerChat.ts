'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

/** Opens (or starts) the business's own conversation with a customer, as the business. Needs inbox.reply. */
export function useOpenCustomerChat(businessId: string) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const openChat = useCallback(async (customerId: string, compose?: 'quote') => {
    if (opening) return;
    setOpening(true);
    try {
      const { roomId } = await api.chat.createDirectChat(customerId, { asBusinessUserId: businessId });
      router.push(`/app/businesses/${businessId}/chat/${roomId}${compose ? `?compose=${compose}` : ''}`);
    } catch (e) {
      toast.error(apiError(e).message || 'Couldn’t open the conversation. Please try again.');
    } finally {
      setOpening(false);
    }
  }, [businessId, opening, router]);
  return { openChat, opening };
}
