import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PublicErrorState from '@/components/scheduling/public/discovery/PublicErrorState';
import BusinessPageInApp from '@/components/business/public/BusinessPageInApp';
import { businessSlugParam, fetchPublicBusiness } from '@/lib/site/business';
import { shopStateAsked } from '@/lib/site/shopStateAsked';

// /b/<name>/<page> for somebody signed in (src/proxy.ts sends them here, and anybody else to the public page).
type Props = { params: Promise<{ username: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  const { data } = await fetchPublicBusiness(username, undefined, await shopStateAsked());
  return { title: data?.business?.name ?? 'Business', robots: { index: false, follow: false } };
}

export default async function BusinessInAppPage({ params }: Props) {
  const { username, slug: rawSlug } = await params;
  const slug = businessSlugParam(rawSlug);
  const { data, status } = await fetchPublicBusiness(username, slug, await shopStateAsked());
  if (!data && status === 404) notFound();
  if (!data) return <PublicErrorState status={status} />;
  return <BusinessPageInApp username={username} slug={slug} initialData={data} />;
}
