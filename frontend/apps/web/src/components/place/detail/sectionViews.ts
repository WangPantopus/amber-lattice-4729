// The section pages' views, each its own download: a section page brings only the one it shows.

import dynamic from 'next/dynamic';
import type { useRouter } from 'next/navigation';

const LOADERS = {
  today: () => import('./TodayDetail'),
  yourHome: () => import('./YourHomeDetail'),
  risk: () => import('./RiskDetail'),
  block: () => import('./BlockDetail'),
  money: () => import('./MoneyDetail'),
  civic: () => import('./CivicDetail'),
  identity: () => import('./IdentityDetail'),
};

export const TodayDetail = dynamic(LOADERS.today);
export const YourHomeDetail = dynamic(LOADERS.yourHome);
export const RiskDetail = dynamic(LOADERS.risk);
export const BlockDetail = dynamic(LOADERS.block);
export const MoneyDetail = dynamic(LOADERS.money);
export const CivicDetail = dynamic(LOADERS.civic);
export const IdentityDetail = dynamic(LOADERS.identity);

/**
 * Fetches, once the browser is idle, what a tap on the overview opens: the section page (one route for all of them, so
 * one prefetch) and its views. Not for someone saving data. Returns the cancel.
 */
export function warmPlacePages(router: ReturnType<typeof useRouter>): () => void {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (connection?.saveData) return () => {};
  const warm = () => {
    router.prefetch('/app/place/your-home', { kind: 'full' });
    Object.values(LOADERS).forEach((load) => { load().catch(() => {}); });
  };
  if (typeof window.requestIdleCallback === 'function') {
    const idle = window.requestIdleCallback(warm, { timeout: 4000 });
    return () => window.cancelIdleCallback(idle);
  }
  const timer = window.setTimeout(warm, 1500);
  return () => window.clearTimeout(timer);
}
