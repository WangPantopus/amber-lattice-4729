import QuestionsPage from '@/components/deals/items/QuestionsPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <QuestionsPage listingId={(await params).id} />;
}
