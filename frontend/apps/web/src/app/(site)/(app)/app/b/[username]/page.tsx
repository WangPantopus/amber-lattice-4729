import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import BusinessPageInApp from '@/components/business/public/BusinessPageInApp';
import { fetchPublicBusiness } from '@/lib/site/business';

// /b/<name> for somebody signed in (src/proxy.ts sends them here, and anybody else to the public page).
type Props = { params: Promise<{ username: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  const { data } = await fetchPublicBusiness(username);
  return { title: data?.business?.name ?? 'Business', robots: { index: false, follow: false } };
}

export default async function BusinessInAppPage({ params }: Props) {
  const { username } = await params;
  const { data, status } = await fetchPublicBusiness(username);
  if (!data && status === 404) notFound();
  return <BusinessPageInApp username={username} initialData={data} />;
}
