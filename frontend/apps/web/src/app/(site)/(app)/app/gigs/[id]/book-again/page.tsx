import BookAgain from '@/components/book-again/BookAgain';

export const metadata = { title: 'Book again · Pantopus' };

export default async function BookAgainPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BookAgain key={id} gigId={id} />;
}
