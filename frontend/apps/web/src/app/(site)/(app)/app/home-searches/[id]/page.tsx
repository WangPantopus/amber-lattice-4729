import HomeSearchPage from '@/components/deals/home/HomeSearchPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <HomeSearchPage id={(await params).id} />;
}
