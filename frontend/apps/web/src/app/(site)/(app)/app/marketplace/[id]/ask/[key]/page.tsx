import QuestionsPage from '@/components/deals/items/QuestionsPage';

export default async function Page({ params }: { params: Promise<{ id: string; key: string }> }) {
  const { id, key } = await params;
  return <QuestionsPage listingId={id} first={key} />;
}
