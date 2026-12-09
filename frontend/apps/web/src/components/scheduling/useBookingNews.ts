"use client";

import { useCallback, useEffect, useRef } from "react";
import { useSocketEvent } from "@/hooks/useSocket";

/** Looked away for less than this, and nothing is read again. */
const AWAY_MS = 20_000;

/**
 * Someone else changed a booking (`bookingId`, or any): its notice arrived, or this tab is looked at again after a while.
 * `onNews` should read again without taking anything off the screen.
 */
export function useBookingNews(onNews: () => void, bookingId?: string) {
  const latest = useRef(onNews);
  useEffect(() => {
    latest.current = onNews;
  });

  useSocketEvent<{ metadata?: { booking_id?: string } | null }>(
    "notification:new",
    useCallback((notice) => {
      const about = notice?.metadata?.booking_id;
      if (about && (!bookingId || about === bookingId)) latest.current();
    }, [bookingId]),
  );

  useEffect(() => {
    let since = 0;
    const onChange = () => {
      if (document.visibilityState === "hidden") since = Date.now();
      else if (since && Date.now() - since > AWAY_MS) latest.current();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
}
