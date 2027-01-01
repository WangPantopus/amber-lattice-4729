import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import * as api from '@pantopus/api';
import { searchFailedText } from '@/lib/searchText';

export type RecipientUser = { id: string; name?: string; username?: string; city?: string | null; state?: string | null };

/**
 * Who a letter goes to, looked up as their name is typed. Picking someone closes the list and doesn't search again for
 * the name it wrote: with [picked] set, there is nothing to look for until the name is changed.
 */
export function useRecipientSearch({ on, query, picked, onPick }: {
  on: boolean;
  query: string;
  picked: boolean;
  onPick: (user: RecipientUser) => void;
}) {
  const [results, setResults] = useState<RecipientUser[]>([]);
  /** The words [results] answer; the last ones stay on screen until the next answer. */
  const [answered, setAnswered] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [attempt, setAttempt] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const words = query.trim();
  const asking = on && !picked && words.length >= 2;

  useEffect(() => {
    setFailed(null);
    if (!asking) {
      setResults([]); setAnswered(''); setOpen(false); setLoading(false); setActiveIndex(-1);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const users = (await api.users.searchUsers(words, { limit: 6 }))?.users || [];
        if (cancelled) return;
        setResults(users); setAnswered(words); setActiveIndex(users.length > 0 ? 0 : -1);
      } catch (error) {
        if (cancelled) return;
        setResults([]); setAnswered(''); setActiveIndex(-1); setFailed(searchFailedText(error));
      }
      setLoading(false);
      // Not over the next field, when the person has gone on.
      if (containerRef.current?.contains(document.activeElement)) setOpen(true);
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [asking, words, attempt]);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((prev) => (prev + 1) % results.length); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1)); return; }
    if (event.key === 'Enter') {
      event.preventDefault();
      // Not from the last words' people while the new ones are on their way.
      const selected = answered === words ? results[Math.max(0, activeIndex)] : undefined;
      if (selected) onPick(selected);
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); setActiveIndex(-1); }
  };

  return {
    results, failed, loading, open, activeIndex, setActiveIndex, containerRef, handleKeyDown,
    close: () => setOpen(false),
    /** Back in the field: the list again, unless someone is picked. */
    reopen: () => { if (asking && (answered || failed)) setOpen(true); },
    retry: () => setAttempt((n) => n + 1),
  };
}
