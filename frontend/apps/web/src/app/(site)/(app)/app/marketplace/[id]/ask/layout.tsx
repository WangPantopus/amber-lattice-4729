import type { Metadata } from 'next';

// What people want to know about something somebody sells (while `deal_items` is on): only for its seller, and not for a search engine.
export const metadata: Metadata = { title: 'Questions', robots: { index: false, follow: false } };

export default function QuestionsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
