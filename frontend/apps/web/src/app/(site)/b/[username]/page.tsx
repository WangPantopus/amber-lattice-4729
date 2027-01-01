import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PublicErrorState from '@/components/scheduling/public/discovery/PublicErrorState';
import SiteFooter from '@/components/site/SiteFooter';
import { businessJsonLd, businessMetadata, fetchPublicBusiness } from '@/lib/site/business';
import { shopStateAsked } from '@/lib/site/shopStateAsked';
import { jsonLd } from '@/lib/site/jsonLd';
import BusinessPublicPageClient from './BusinessPublicPageClient';

type Props = { params: Promise<{ username: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  const { data, status } = await fetchPublicBusiness(username, undefined, await shopStateAsked());
  if (!data) {
    return {
      title: { absolute: status === 404 ? 'Business not found | Pantopus' : 'Business | Pantopus' },
      // Not for one that can't be read right now: a search engine would let go of it.
      ...(status === 404 ? { robots: { index: false, follow: false } } : {}),
    };
  }
  return businessMetadata(data);
}

export default async function BusinessPublicPage({ params }: Props) {
  const { username } = await params;
  const { data, status } = await fetchPublicBusiness(username, undefined, await shopStateAsked());
  if (!data && status === 404) notFound();
  if (!data) return <PublicErrorState status={status} />;

  return (
    <>
      {data ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(businessJsonLd(data)) }}
        />
      ) : null}
      <BusinessPublicPageClient username={username} initialData={data} />
      <SiteFooter />
    </>
  );
}
