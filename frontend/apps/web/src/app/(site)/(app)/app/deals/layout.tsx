import type { Metadata } from 'next';

// A person's own instructions to Pantopus (while `deal_agent` is on). Nobody else ever gets an answer here, and none of it is for a search engine.
export const metadata: Metadata = { title: 'Taken care of', robots: { index: false, follow: false } };

export default function DealsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
