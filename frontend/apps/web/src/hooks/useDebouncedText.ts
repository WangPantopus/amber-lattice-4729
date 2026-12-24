import { useEffect, useState } from 'react';

/** What was typed, trimmed, once the typing pauses; an emptied box counts at once. */
export function useDebouncedText(text: string, ms = 250): string {
  const typed = text.trim();
  const [settled, setSettled] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(typed), typed ? ms : 0);
    return () => clearTimeout(timer);
  }, [typed, ms]);
  return typed ? settled : '';
}
