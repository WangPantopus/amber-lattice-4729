import type { Metadata } from 'next';
import {
  buildShareMetadata,
  displayNameForUser,
  fetchPublicUser,
  normalizePublicProfileIdentifier,
  summarizeText,
} from '@/lib/publicShare';
import { launchFeatures } from '@/lib/featureFlags';
import { fetchSignedOutProfilePage } from '@/lib/server/profilePage';
import { isProfilePage } from '@/components/profile/sources/contract';
import { pageSays, pictureVersion, signedOutCopy } from '@/components/profile/sources/share';
import { buildUserProfilePath, buildUserProfileShareUrl } from '@pantopus/utils';
import { businessJsonLd, businessMetadata, fetchPublicBusiness } from '@/lib/site/business';
import { jsonLd, ORGANIZATION_ID, SITE_URL, WEBSITE_ID } from '@/lib/site/jsonLd';
import PublicProfileClient from './PublicProfileClient';

/** The profile with sources as a signed-out visitor gets it, or null (the key is off, or no page came back). */
async function signedOutPage(username: string) {
  if (!launchFeatures.profileSources) return null;
  try {
    const result = await fetchSignedOutProfilePage(username);
    return isProfilePage(result.data) ? result.data : null;
  } catch {
    // Any failure (no backend while building, an older server) draws today's page.
    return null;
  }
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** `?card=1`: the person's card (board 17), a page of its own. */
async function cardRequested(searchParams: SearchParams | undefined): Promise<boolean> {
  try {
    return (await searchParams)?.card === '1';
  } catch {
    return false;
  }
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams?: SearchParams;
}): Promise<Metadata> {
  const { username } = await params;
  const card = await cardRequested(searchParams);
  const normalizedUsername = normalizePublicProfileIdentifier(username);
  const [result, page] = await Promise.all([fetchPublicUser(normalizedUsername), signedOutPage(normalizedUsername)]);
  const profile = result.data;

  if (!profile) {
    // Only a 404 means there is no such profile. Any other failure is
    // temporary, so the tab title must not claim the profile doesn't exist.
    if (result.status !== 404) return { title: 'Pantopus', robots: { index: false, follow: false } };
    return {
      title: 'Profile Not Found | Pantopus',
      description: 'This Pantopus profile could not be found.',
      robots: { index: false, follow: false },
    };
  }

  const path = buildUserProfilePath(normalizedUsername);
  const appArgument = buildUserProfileShareUrl(normalizedUsername);
  const isBusiness = (profile.accountType ?? profile.account_type) === 'business';

  if (isBusiness) {
    // The API said just now that it is public: its profile is a 404 when it isn't.
    const biz = await fetchPublicBusiness(normalizedUsername, undefined, 'public');
    if (biz.data) return businessMetadata(biz.data);
  }

  if (page && !isBusiness) {
    // The link shows what the page shows: the name and portrait always, Says only while that part is on, and the
    // page is listed by search engines only when the person said so.
    const name = page.header.name.trim() || displayNameForUser(profile);
    const says = pageSays(page);
    return {
      ...buildShareMetadata({
        title: name,
        description: summarizeText(says ?? '', 160, `${name} on Pantopus.`),
        path,
        appArgument,
        // The portrait in its rings, the name, and Says only while it reaches anyone (/api/og/profile).
        images: [`/api/og/profile?u=${encodeURIComponent(page.header.username || normalizedUsername)}&v=${pictureVersion(page)}`],
      }),
      // The card is the same page on two faces: never listed on its own.
      robots: page.listed === true && !card
        ? { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } }
        : { index: false, follow: false },
    };
  }

  const fullName = displayNameForUser(profile);
  const bioSource = typeof profile.bio === 'string' ? profile.bio : '';

  return buildShareMetadata({
    title: fullName,
    description: summarizeText(
      bioSource,
      160,
      `${fullName} on Pantopus. Connect, message, and see their work.`,
    ),
    path: isBusiness ? `/b/${encodeURIComponent(normalizedUsername)}` : path,
    appArgument,
    images: profile.profile_picture_url ? [profile.profile_picture_url] : null,
  });
}

export default async function PublicProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams?: SearchParams;
}) {
  const { username } = await params;
  const card = await cardRequested(searchParams);
  const normalizedUsername = normalizePublicProfileIdentifier(username);
  const [result, page] = await Promise.all([fetchPublicUser(normalizedUsername), signedOutPage(normalizedUsername)]);
  const isBusiness = Boolean(result.data && (result.data.accountType ?? result.data.account_type) === 'business');
  const biz = isBusiness ? await fetchPublicBusiness(normalizedUsername, undefined, 'public') : null;
  // With the page, the signed-out copy carries only what the page always shows (who it is), so nothing a part keeps
  // off rides along in the page's source.
  const initialProfile = page && result.data ? signedOutCopy(result.data) : result.data;
  const isListedPersonal = !card && Boolean(page && page.listed === true && result.data) && !isBusiness;

  const structuredLd = biz?.data
    ? businessJsonLd(biz.data)
    : isListedPersonal && page
      ? (() => {
          const name = page.header.name.trim() || displayNameForUser(result.data);
          const handle = page.header.username || normalizedUsername;
          const url = `${SITE_URL}${buildUserProfilePath(handle)}`;
          const says = pageSays(page);
          const ogImage = `${SITE_URL}/api/og/profile?u=${encodeURIComponent(handle)}&v=${pictureVersion(page)}`;
          return {
            '@context': 'https://schema.org',
            '@graph': [
              {
                '@type': 'ProfilePage',
                '@id': url,
                url,
                name,
                ...(says ? { description: summarizeText(says, 240) } : {}),
                inLanguage: 'en-US',
                mainEntity: { '@id': `${url}#person` },
                isPartOf: { '@id': WEBSITE_ID },
                publisher: { '@id': ORGANIZATION_ID },
                breadcrumb: { '@id': `${url}#breadcrumb` },
              },
              {
                '@type': 'Person',
                '@id': `${url}#person`,
                name,
                ...(handle ? { alternateName: `@${handle}` } : {}),
                url,
                image: ogImage,
                ...(says ? { description: summarizeText(says, 240) } : {}),
              },
              {
                '@type': 'BreadcrumbList',
                '@id': `${url}#breadcrumb`,
                itemListElement: [
                  { '@type': 'ListItem', position: 1, name: 'Pantopus', item: SITE_URL },
                  { '@type': 'ListItem', position: 2, name, item: url },
                ],
              },
            ],
          };
        })()
      : null;

  if (!structuredLd) {
    return <PublicProfileClient username={normalizedUsername} initialProfile={initialProfile} initialPage={page} cardView={card} />;
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredLd) }} />
      <PublicProfileClient username={normalizedUsername} initialProfile={initialProfile} initialPage={page} cardView={card} />
    </>
  );
}
