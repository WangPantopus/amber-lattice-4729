import { fetchBusinessFees } from '@/lib/site/businessFees';
import PillarPage from '../_components/PillarPage';
import { pageMetadata } from '../_lib/seo';
import { marketplaceContent } from './content';

export const metadata = pageMetadata({
  path: '/marketplace',
  title: 'Marketplace: buy and sell used things near you | Pantopus',
  description:
    'Buy, sell and give away furniture, tools, bikes and more near you. Make an offer, agree on pickup or delivery, and your card is charged only once you have it.',
});

// The fee is the server's own sentence, read again within the hour.
export const revalidate = 600;

export default async function MarketplacePage() {
  return <PillarPage c={marketplaceContent(await fetchBusinessFees())} />;
}
