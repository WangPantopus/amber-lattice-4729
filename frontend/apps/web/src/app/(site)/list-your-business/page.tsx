import type { Metadata } from 'next';
import ListYourBusiness from './ListYourBusiness';

// The one-minute way to a business page: where a customer's invitation opens. /businesses is the page for search.
export const metadata: Metadata = {
  title: 'List your business | Pantopus',
  description: 'Make a free page for your business on Pantopus in about a minute.',
  robots: { index: false, follow: true },
};

export default function ListYourBusinessPage() {
  return <ListYourBusiness />;
}
