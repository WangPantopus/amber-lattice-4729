import { redirect } from 'next/navigation';

// The items are managed on the business dashboard's Catalog tab; this older page only leads there.
export default async function BusinessCatalogNewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/app/businesses/${encodeURIComponent(id)}/dashboard?tab=catalog`);
}
