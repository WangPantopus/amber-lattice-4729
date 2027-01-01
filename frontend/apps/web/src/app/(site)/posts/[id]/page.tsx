import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  buildCanonicalAppUrlForPost,
  buildCanonicalPathForPost,
  buildCanonicalShareUrlForPost,
  buildPostAppUrl,
  buildPostPath,
  buildPostShareUrl,
} from '@pantopus/utils';
import {
  buildShareMetadata,
  displayNameForUser,
  fetchPublicPost,
  formatLocationLine,
  getStoreDownloadCta,
  pickPreviewImage,
  storePlatform,
  summarizeText,
} from '@/lib/publicShare';
import OpenInAppButton from '@/components/public-share/OpenInAppButton';
import JustInstalledHint from '@/components/public-share/JustInstalledHint';
import StoreLink from '@/components/public-share/StoreLink';
import { authPageHref } from '@/lib/auth-utils';
import { jsonLd } from '@/lib/site/jsonLd';
import { fetchNewsStoryByPost, newsStoryMetadata, newsStoryWhereOfAnswer } from '@/lib/site/news';
import NewsStoryPage from '../../news/_components/NewsStoryPage';
import { kindNameOf } from '@/components/reinvented/pulse/kindNames';

const SITE_URL = 'https://pantopus.com';

const STORY_TOPICS: Record<string, string> = {
  events: 'Events', kids: 'Kids & schools', sports: 'Sports', government: 'Government', business: 'Business',
  safety: 'Roads & safety',
};

/**
 * A story Today's Around you posted for an outlet (the server marks it in `post_metadata.around_you` and gives every
 * reader the outlet's name and link): the outlet published it, so this page names the outlet, links to the story
 * there and sets the headline apart from the outlet's summary. Null for every other post.
 */
function storyOf(post: { content?: string | null; post_metadata?: Record<string, unknown> | null }) {
  const meta = post.post_metadata;
  const around = meta?.around_you as { topics?: unknown } | undefined;
  if (!around || typeof around !== 'object') return null;
  const text = String(post.content || '');
  const cut = text.indexOf('\n');
  let link: string | null = null;
  try {
    const url = new URL(String(meta?.source_url || ''));
    if (url.protocol === 'https:' || url.protocol === 'http:') link = url.href;
  } catch { /* no link */ }
  const name = typeof meta?.source_name === 'string' ? meta.source_name.trim() : '';
  const topics = Array.isArray(around.topics) ? around.topics : [];
  return {
    headline: (cut < 0 ? text : text.slice(0, cut)).trim(),
    summary: cut < 0 ? '' : text.slice(cut + 1).trim(),
    outlet: name.replace(/\s*\(subscription\)$/i, '') || null,
    readAt: name || null,
    link,
    topic: topics.map((topic) => STORY_TOPICS[String(topic)]).find(Boolean) ?? 'Local news',
  };
}

/**
 * A Moment's link (founder, 2026-11-29: public unless kept to connections): the server shows a live Moment for everyone
 * nearby here, marked `post_metadata.moment`. It plays in Moments in the apps and on the web, and ends within a day or
 * so, so its page is never indexed. Null for every other post.
 */
function momentOf(post: { post_metadata?: Record<string, unknown> | null }) {
  const moment = post.post_metadata?.moment as { kind?: unknown } | undefined;
  if (!moment || typeof moment !== 'object') return null;
  return { kind: typeof moment.kind === 'string' ? moment.kind : null };
}

const momentAppUrl = (id: string) => `pantopus:///moments/${encodeURIComponent(id)}`;
const momentWebPath = (id: string) => `/app/moments/${encodeURIComponent(id)}`;

/**
 * The Around you story whose post this is (Around you Magazine, 2026-12-02), with its public page's address: the post's
 * link draws the story's public page, its canonical link on the story's /news page. Null for every other post, which
 * draws as before.
 */
async function newsStoryOf(id: string) {
  const data = await fetchNewsStoryByPost(id);
  const where = data ? newsStoryWhereOfAnswer(data) : null;
  return data && where ? { data, where } : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const [result, newsStory] = await Promise.all([fetchPublicPost(id), newsStoryOf(id)]);
  if (newsStory) return newsStoryMetadata(newsStory.data, newsStory.where);
  const post = result.data;

  if (!post) {
    return {
      title: 'Post Not Available | Pantopus',
      description: result.status === 403
        ? 'This post is not publicly shareable.'
        : result.status === 404
          ? 'This Pantopus post could not be found.'
          : 'This post could not be loaded. Please try again.',
      robots: { index: false, follow: false },
    };
  }

  const metaShareRef = {
    id,
    ref_task_id: post.ref_task_id ?? null,
    ref_listing_id: post.ref_listing_id ?? null,
  };

  const metaStory = storyOf(post);
  if (momentOf(post)) {
    const author = displayNameForUser(post.creator, 'Someone');
    return {
      ...buildShareMetadata({
        title: `${author}'s Moment`,
        description: summarizeText(post.content, 160, 'A Moment on Pantopus.'),
        path: buildPostPath(id),
        appArgument: momentAppUrl(id),
        image: pickPreviewImage(post.media_urls),
      }),
      robots: { index: false, follow: false },
    };
  }
  return buildShareMetadata({
    title: metaStory?.headline || post.title || summarizeText(post.content, 70, '') || `${kindNameOf(post.post_type)} on Pantopus`,
    description: summarizeText(
      metaStory ? (metaStory.summary || `From ${metaStory.outlet || 'a local outlet'}, on Pantopus.`) : post.content,
      160,
      'See this post on Pantopus.'
    ),
    path: buildCanonicalPathForPost(metaShareRef),
    appArgument: buildCanonicalAppUrlForPost(metaShareRef),
    image: pickPreviewImage(post.media_urls, post.media_live_urls),
  });
}

export default async function PublicPostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [result, newsStory] = await Promise.all([fetchPublicPost(id), newsStoryOf(id)]);
  if (newsStory) return <NewsStoryPage data={newsStory.data} where={newsStory.where} />;
  const post = result.data;
  const userAgent = (await headers()).get('user-agent') || '';
  // Getting the app from this page carries the post's link through the install.
  const storeCta = getStoreDownloadCta(userAgent, post && momentOf(post) ? momentWebPath(id) : buildPostPath(id));
  const fallbackUrl = storeCta?.href ?? null;
  const copyPath = storeCta?.copyPath ?? null;

  if (!post && result.status === 404) {
    notFound();
  }

  if (!post) {
    // Only a 403 means the post is not shareable; any other failure is a failed read.
    const accessRestricted = result.status === 403;
    return (
      <main className="min-h-screen bg-app text-app">
        <div className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-4 text-center sm:px-6">
          <p className="rounded-full bg-surface-muted px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
            Post Share
          </p>
          <h1 className="mt-6 text-3xl font-semibold tracking-tight text-app">
            {accessRestricted ? "This post isn't publicly shareable" : "Couldn't load this post"}
          </h1>
          <p className="mt-4 max-w-xl text-base leading-7 text-app-text-secondary">
            {accessRestricted
              ? 'The link works, but this post can only be viewed by people who have access to it in Pantopus.'
              : 'Something went wrong while loading this page. Please try again.'}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-center">
            {!accessRestricted ? (
              <a
                href={`/posts/${encodeURIComponent(id)}`}
                className="rounded-full border border-app px-5 py-2.5 text-sm font-semibold text-app hover:bg-surface-muted"
              >
                Try Again
              </a>
            ) : null}
            <OpenInAppButton
              appUrl={buildPostAppUrl(id)}
              linkHref={buildPostShareUrl(id)}
              fallbackUrl={fallbackUrl}
              copyPath={copyPath}
              className="rounded-full bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
            >
              Open In Pantopus
            </OpenInAppButton>
            {storeCta ? (
              <StoreLink
                href={storeCta.href}
                copyPath={copyPath}
                className="rounded-full border border-app px-5 py-2.5 text-sm font-semibold text-app hover:bg-surface-muted"
              >
                {storeCta.label}
              </StoreLink>
            ) : null}
            {accessRestricted ? (
              // Signed-in visitors never see this page (the middleware opens the post in the app),
              // so on a computer signing in is the way through.
              <Link
                href={authPageHref('/login', `/app/feed/post/${encodeURIComponent(id)}`)}
                className="rounded-full border border-app px-5 py-2.5 text-sm font-semibold text-app hover:bg-surface-muted"
              >
                Sign In To View
              </Link>
            ) : null}
            <Link
              href="/"
              className="rounded-full border border-app px-5 py-2.5 text-sm font-semibold text-app hover:bg-surface-muted"
            >
              Back To Pantopus
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const creatorName = displayNameForUser(post.creator, 'Pantopus member');
  const story = storyOf(post);
  const moment = momentOf(post);
  const replies = Number(post.comment_count) || 0;
  const image = pickPreviewImage(post.media_urls, post.media_live_urls);
  // The public author has no city or state; the post's own place name is its location. A Home post's place is its
  // city, which is also the Home's public name, so the byline says it once.
  const placeName = formatLocationLine(post.location_name);
  const location = placeName !== creatorName ? placeName : null;
  const shareRef = {
    id,
    ref_task_id: post.ref_task_id ?? null,
    ref_listing_id: post.ref_listing_id ?? null,
  };
  const canonicalUrl = `${SITE_URL}${buildCanonicalPathForPost(shareRef)}`;
  // Where the buttons go: a Moment plays in Moments, any other post opens as itself.
  const appUrl = moment ? momentAppUrl(id) : buildCanonicalAppUrlForPost(shareRef);
  const linkHref = moment ? `${SITE_URL}${momentWebPath(id)}` : buildCanonicalShareUrlForPost(shareRef);
  const signInTo = moment ? momentWebPath(id) : `/app/feed/post/${encodeURIComponent(id)}`;
  const postHeadline = story?.headline || post.title || summarizeText(post.content, 80, 'Post on Pantopus');
  const postLd = {
    '@context': 'https://schema.org',
    '@type': 'SocialMediaPosting',
    url: canonicalUrl,
    mainEntityOfPage: canonicalUrl,
    headline: postHeadline,
    ...(post.content ? { articleBody: summarizeText(story ? (story.summary || story.headline) : post.content, 500) } : {}),
    ...(post.created_at ? { datePublished: post.created_at } : {}),
    ...(image ? { image } : {}),
    author: { '@type': story?.outlet ? 'Organization' : 'Person', name: story?.outlet || creatorName },
    ...(location ? { contentLocation: { '@type': 'Place', name: location } } : {}),
    publisher: { '@id': `${SITE_URL}/#organization` },
  };

  return (
    <main className="min-h-screen bg-app text-app">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(postLd) }} />
      <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center justify-between gap-4">
          <Link href="/" className="text-sm font-semibold text-app hover:opacity-80">
            Pantopus
          </Link>
          <div className="flex items-center gap-3">
            <OpenInAppButton
              appUrl={appUrl}
              linkHref={linkHref}
              fallbackUrl={fallbackUrl}
              copyPath={copyPath}
              className="rounded-full bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
            >
              Open In App
            </OpenInAppButton>
          </div>
        </div>

        <article className="overflow-hidden rounded-3xl border border-app bg-surface shadow-sm">
          {image ? (
            story ? (
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-surface-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
                />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image}
                  alt={story.headline || post.title || 'Pantopus local news'}
                  referrerPolicy="no-referrer"
                  className="relative h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="aspect-[16/9] w-full bg-surface-muted">
                <img
                  src={image}
                  alt={post.title || 'Pantopus post'}
                  className="h-full w-full object-cover"
                />
              </div>
            )
          ) : null}

          <div className="space-y-5 p-6 sm:p-8">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
              <span className="rounded-full bg-primary-50 px-3 py-1 text-primary-700">
                {story ? story.topic : moment ? 'Moment' : kindNameOf(post.post_type)}
              </span>
              {/* Every post is "open" until a question is solved: only that says something. */}
              {post.state === 'solved' ? <span className="rounded-full bg-surface-muted px-3 py-1">Solved</span> : null}
            </div>

            {story ? (
              <div data-testid="publicStory">
                <h1 className="text-2xl font-semibold tracking-tight text-app sm:text-3xl break-words">
                  {story.headline}
                </h1>
                {story.summary ? (
                  <p className="mt-3 text-base leading-7 text-app-text-secondary break-words">{story.summary}</p>
                ) : null}
                {story.link ? (
                  <a
                    href={story.link}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    data-testid="publicStoryLink"
                    className="mt-4 inline-flex rounded-full border border-app px-4 py-2 text-sm font-semibold text-app hover:bg-surface-muted"
                  >
                    {story.readAt ? `Read at ${story.readAt}` : 'Read the story'}
                  </a>
                ) : null}
              </div>
            ) : (
            <div>
              {post.title ? (
                <h1 className="text-3xl font-semibold tracking-tight text-app sm:text-4xl">
                  {post.title}
                </h1>
              ) : (
                <h1 className="sr-only">{postHeadline}</h1>
              )}
              <p className="mt-3 text-base leading-7 text-app-text-secondary whitespace-pre-wrap break-words">
                {post.content || ''}
              </p>
            </div>
            )}

            <div className="rounded-2xl bg-surface-muted px-4 py-3 text-sm text-app-text-secondary">
              <span className="font-semibold text-app">{story?.outlet || creatorName}</span>
              {story?.outlet ? ` · via ${creatorName}` : ''}
              {location ? ` · ${location}` : ''}
              {post.created_at ? ` · ${new Date(post.created_at).toLocaleString()}` : ''}
            </div>
          </div>
        </article>

        <div className="mt-6 rounded-3xl border border-app bg-surface p-6 shadow-sm">
          <p className="text-sm leading-6 text-app-text-secondary" data-testid="publicPostInvite">
            {story && replies > 0
              ? `${replies === 1 ? '1 local reply' : `${replies} local replies`} so far. Join in to read ${replies === 1 ? 'it' : 'them'} and add yours.`
              : story
                ? 'Join the local conversation on Pantopus — you can even reply with a made-up name.'
                : moment
                  ? 'Open this Moment in Pantopus to react, reply, and see what else is happening nearby.'
                  : 'Open this post in Pantopus to reply, react, and keep up with the conversation.'}
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <Link
              href={authPageHref('/login', signInTo)}
              className={story
                ? 'rounded-full bg-primary-600 px-5 py-2.5 text-center text-sm font-semibold text-white hover:bg-primary-700'
                : 'rounded-full border border-app px-5 py-2.5 text-center text-sm font-semibold text-app hover:bg-surface-muted'}
            >
              {moment ? 'See more Moments' : 'Join the conversation'}
            </Link>
            <OpenInAppButton
              appUrl={appUrl}
              linkHref={linkHref}
              fallbackUrl={fallbackUrl}
              copyPath={copyPath}
              className={story
                ? 'rounded-full border border-app px-5 py-2.5 text-center text-sm font-semibold text-app hover:bg-surface-muted'
                : 'rounded-full bg-primary-600 px-5 py-2.5 text-center text-sm font-semibold text-white hover:bg-primary-700'}
            >
              Open In Pantopus
            </OpenInAppButton>
            {storeCta && !story ? (
              <StoreLink
                href={storeCta.href}
                copyPath={copyPath}
                className="rounded-full border border-app px-5 py-2.5 text-center text-sm font-semibold text-app hover:bg-surface-muted"
              >
                {storeCta.label}
              </StoreLink>
            ) : null}
            {!story ? (
              <Link
                href="/"
                className="rounded-full border border-app px-5 py-2.5 text-center text-sm font-semibold text-app hover:bg-surface-muted"
              >
                Back To Pantopus
              </Link>
            ) : null}
          </div>
          {storeCta && story ? (
            <div className="mt-3 text-xs text-app-text-secondary">
              <StoreLink href={storeCta.href} copyPath={copyPath} className="font-semibold text-primary-600 hover:underline">
                {storeCta.label}
              </StoreLink>
            </div>
          ) : null}
          {storeCta ? <div className="mt-4"><JustInstalledHint what={moment ? 'this Moment' : 'this post'} platform={storePlatform(userAgent)} /></div> : null}
        </div>
      </div>
    </main>
  );
}
