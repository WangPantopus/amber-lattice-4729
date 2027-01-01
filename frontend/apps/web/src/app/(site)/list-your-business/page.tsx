import { publicPageMetadata } from '@/lib/site/pageMetadata';
import ListYourBusiness from './ListYourBusiness';

// The one-minute way to a business page: where a customer's invitation opens (the name it carries is in the address's
// hash, so every visit is this one address), and where /businesses sends an owner whose business isn't found.
export const metadata = publicPageMetadata({
  path: '/list-your-business',
  title: 'List your business free: your own page in about a minute',
  description: 'Make a free page for your business on Pantopus in about a minute: a name, what you do and your city. Your street is never asked for, and nothing shows until you publish.',
});

export default function ListYourBusinessPage() {
  return <ListYourBusiness />;
}
