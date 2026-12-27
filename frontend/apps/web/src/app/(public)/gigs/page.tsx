import { fetchBusinessFees } from '@/lib/site/businessFees';
import PillarPage from '../_components/PillarPage';
import { pageMetadata } from '../_lib/seo';
import { gigsContent } from './content';

export const metadata = pageMetadata({
  path: '/gigs',
  title: 'Gigs: find local help or odd jobs near you | Pantopus',
  description:
    'Post a job, from yard work and moving to a shelf to hang, compare bids from people near you and pay when it’s done. Or find odd jobs near you and get paid.',
});

// The fee is the server's own sentence, read again within the hour.
export const revalidate = 600;

export default async function GigsPage() {
  return <PillarPage c={gigsContent(await fetchBusinessFees())} />;
}
