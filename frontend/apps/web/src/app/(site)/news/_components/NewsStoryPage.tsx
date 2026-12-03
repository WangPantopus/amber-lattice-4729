import type { PublicNewsStory } from '@pantopus/api';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL, buildPostAppUrl, buildPostPath, buildPostShareUrl } from '@pantopus/utils';
import PublicStoryReader from '@/components/hub/around-you/PublicStoryReader';
import SiteFooter from '@/components/site/SiteFooter';
import { playStoreUrlCarrying } from '@/lib/publicShare';
import { jsonLd } from '@/lib/site/jsonLd';
import { fetchNewsSitemap, hubPathsOf, newsStoryLd, storyAppPath, storyCrumbs, type NewsStoryWhere } from '@/lib/site/news';

// A story's public page, as /news/<state>/<city>/<slug> draws it and /posts/<id> draws it for the story's post: its
// structured data, the public Story Reader and the site's footer. The breadcrumb links a place's page only when the
// server lists it (a place with fewer than three ready briefs has none).
export default async function NewsStoryPage({ data, where }: {
  data: PublicNewsStory;
  where: NewsStoryWhere;
}) {
  const crumbs = storyCrumbs(where, data.story, hubPathsOf(await fetchNewsSitemap()));
  const appPath = storyAppPath(data.story.id);
  // On a phone, "Open in Pantopus" opens the story's post by the link every store app already claims (/posts/<id>):
  // an app from before the Story Reader shows the post, a newer one opens the Story Reader for it (CONTRACT §3.6).
  const postPath = buildPostPath(data.story.post_id);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(newsStoryLd(data, where, crumbs)) }} />
      {/* The reader gets what it draws, nothing more: not the server's structured data or the addresses it names. */}
      <PublicStoryReader
        story={{ ...data.story, share_url: where.canonical }}
        brief={data.brief}
        timeline={Array.isArray(data.timeline) ? data.timeline : []}
        sources={data.sources}
        crumbs={crumbs}
        canonicalUrl={where.canonical}
        appPath={appPath}
        postPath={postPath}
        postAppUrl={buildPostAppUrl(data.story.post_id)}
        postShareUrl={buildPostShareUrl(data.story.post_id)}
        appStoreUrl={IOS_APP_STORE_URL || null}
        playStoreUrl={ANDROID_PLAY_STORE_URL ? playStoreUrlCarrying(ANDROID_PLAY_STORE_URL, postPath) : null}
      />
      <SiteFooter />
    </>
  );
}
