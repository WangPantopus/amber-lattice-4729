'use client';

import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { businesses } from '@pantopus/api';
import { isServerBehind } from '@/lib/optionalRead';

const LOOK_AGAIN_MS = 2 * 60 * 1000;

export interface BusinessNeeds {
  list: businesses.BusinessNeedsYou | null;
  reading: boolean;
  /** There is no list: the server is older than this page, or the read failed. */
  missing: boolean;
  /** The read failed, which is never the same as nothing. */
  failed: boolean;
  trying: boolean;
  again: () => void;
}

/**
 * What needs this member at this business, for its Home. Read again when the window comes back, every two minutes, and when
 * an order came in or was answered ([orders]: how many wait). A list that was read stays while it is read again.
 */
export function useBusinessNeedsYou(businessId: string, { drawn, orders }: { drawn: boolean; orders: number }): BusinessNeeds {
  const read = useQuery({
    queryKey: ['business-needs-you', businessId],
    queryFn: () => businesses.getBusinessNeedsYou(businessId),
    enabled: drawn,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LOOK_AGAIN_MS,
    retry: (count, error) => count < 1 && !isServerBehind(error),
  });
  const { refetch } = read;
  const seen = useRef(orders);
  useEffect(() => {
    if (seen.current === orders) return;
    seen.current = orders;
    if (drawn) void refetch();
  }, [orders, drawn, refetch]);
  return {
    // One that couldn't be read again stays, and a line under it says so.
    list: read.data ?? null,
    reading: read.isPending,
    missing: read.isError && !read.data,
    failed: read.isError && !isServerBehind(read.error),
    trying: read.isFetching,
    again: () => { void refetch(); },
  };
}
