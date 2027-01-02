'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { toast } from '@/components/ui/toast-store';
import { queueKey } from './useOrderQueue';

const OPEN = ['accepted', 'preparing', 'ready'];
/** What an answer in a sheet about money rests on: whether it is new, open or over, and what went back or was left out. */
const footing = (order: QueueOrder) => [order.status === 'placed' ? 'new' : OPEN.includes(order.status) ? 'open' : order.status, order.refunded_cents ?? 0, (order.delivery ?? order.shipping)?.left_out.length ?? 0].join();

/**
 * The order a sheet about its money was opened for, as it is by now. Only for one the shop brings or ships: somebody else can have it with them, deliver
 * it, ship it or leave something out while the sheet is open. Then what the sheet says isn't true any more, and it closes (`settling`: it is being
 * sent, or waits for its answer, and looks after itself).
 */
export function useSheetOrder(businessId: string, opened: QueueOrder, settling: boolean, onClose: () => void): QueueOrder {
  const read = useQuery({
    queryKey: [...queueKey(businessId), 'one', opened.id],
    queryFn: async () => (await storefrontOrders.getQueueOrder(businessId, opened.id)).order,
    enabled: Boolean(opened.delivery || opened.shipping),
    staleTime: 0,
    refetchInterval: 10_000,
    retry: false,
  });
  // An answer kept from before this opened says less than what it was opened with.
  const now = (opened.delivery || opened.shipping) && read.isFetchedAfterMount && read.data ? read.data : opened;
  const moved = !settling && footing(now) !== footing(opened);
  useEffect(() => {
    if (!moved) return;
    onClose();
    toast.info(`${opened.order_number} just changed. Look at it again.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);
  return now;
}
