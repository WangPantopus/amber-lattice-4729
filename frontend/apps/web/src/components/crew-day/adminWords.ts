import { useCallback, useEffect, useState } from 'react';

// The pilot's days are the ones of the street, wherever staff read this.
const ZONE = 'America/Los_Angeles';
/** A date without a time, as it is written. */
export const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const dayOf = (at: string) => new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: ZONE });
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: ZONE });
/** The day after today there: a review is for later. */
export const tomorrow = () => { const at = new Date(`${today()}T12:00:00Z`); at.setUTCDate(at.getUTCDate() + 1); return at.toISOString().slice(0, 10); };
export const nextReview = (iso: string | null) => (!iso ? 'No date set' : iso < today() ? `Was due ${day(iso)}` : day(iso));

const read = (key: string): Record<string, string> => { try { return JSON.parse(window.sessionStorage.getItem(key) || '{}'); } catch { return {}; } };
export const isKept = (key: string) => Object.values(read(key)).some(Boolean);
/** What staff type before it is written down, kept in this tab: looking something up leaves the page. */
export function useKept(key: string): [Record<string, string>, (said: Record<string, string>) => void, () => void] {
  const [said, setSaid] = useState(() => read(key));
  useEffect(() => { try { if (Object.values(said).some(Boolean)) window.sessionStorage.setItem(key, JSON.stringify(said)); else window.sessionStorage.removeItem(key); } catch { /* It still works on this page. */ } }, [key, said]);
  const forget = useCallback(() => { setSaid({}); try { window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ } }, [key]);
  return [said, setSaid, forget];
}
