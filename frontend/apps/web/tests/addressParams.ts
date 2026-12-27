// `useSearchParams` for tests of pages that name a view in their address: it follows window.history, as Next's does.
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

(['pushState', 'replaceState'] as const).forEach((name) => {
  const original = window.history[name].bind(window.history);
  window.history[name] = (...args: Parameters<History['pushState']>) => { original(...args); tell(); };
});
window.addEventListener('popstate', tell);

export function useAddressParams(): URLSearchParams {
  return new URLSearchParams(useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => window.location.search,
    () => '',
  ));
}
