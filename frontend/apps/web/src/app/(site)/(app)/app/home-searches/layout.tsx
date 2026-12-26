import type { Metadata } from 'next';

// A search shared with the people one lives with (while `deal_household` is on). Only somebody who joined it gets an answer here, and none of it is for a search engine.
export const metadata: Metadata = { title: 'A search of your home', robots: { index: false, follow: false } };

export default function HomeSearchesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
