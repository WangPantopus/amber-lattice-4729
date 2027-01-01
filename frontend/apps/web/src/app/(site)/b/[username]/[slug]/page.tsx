import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PublicErrorState from '@/components/scheduling/public/discovery/PublicErrorState';
import SiteFooter from '@/components/site/SiteFooter';
import { businessJsonLd, businessMetadata, businessSlugParam, fetchPublicBusiness } from '@/lib/site/business';
import { shopStateAsked } from '@/lib/site/shopStateAsked';
import { jsonLd } from '@/lib/site/jsonLd';
import BusinessPublicPageClient from '../BusinessPublicPageClient';

type Props = { params: Promise<{ username: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username, slug: rawSlug } = await params;
  const slug = businessSlugParam(rawSlug);
  const { data, status } = await fetchPublicBusiness(username, slug, await shopStateAsked());
  if (!data) {
    return {
      title: { absolute: status === 404 ? 'Business page not found | Pantopus' : 'Business | Pantopus' },
      // Not for one that can't be read right now: a search engine would let go of it.
      ...(status === 404 ? { robots: { index: false, follow: false } } : {}),
    };
  }
  return businessMetadata(data, slug);
}

export default async function BusinessPublicSlugPage({ params }: Props) {
  const { username, slug: rawSlug } = await params;
  const slug = businessSlugParam(rawSlug);
  const { data, status } = await fetchPublicBusiness(username, slug, await shopStateAsked());
  if (!data && status === 404) notFound();
  if (!data) return <PublicErrorState status={status} />;

  return (
    <>
      {data ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(businessJsonLd(data, slug)) }}
        />
      ) : null}
      <BusinessPublicPageClient username={username} initialSlug={slug} initialData={data} />
      <SiteFooter />
    </>
  );
}
