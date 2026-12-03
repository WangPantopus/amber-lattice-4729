import { preload } from 'react-dom';
import type { PublicNewsStory } from '@pantopus/api';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL, buildPostAppUrl, buildPostPath, buildPostShareUrl } from '@pantopus/utils';
import PublicStoryReader from '@/components/hub/around-you/PublicStoryReader';
import SiteFooter from '@/components/site/SiteFooter';
import { playStoreUrlCarrying } from '@/lib/publicShare';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { jsonLd } from '@/lib/site/jsonLd';
import {
  fetchNewsSitemap, hubPathsOf, newsStoryLd, newsStoryModified, storyAppPath, storyCrumbs, type NewsStoryWhere,
} from '@/lib/site/news';

const READER_PREFS_SCRIPT = "try{var d=document.documentElement,s=localStorage.getItem('pantopus.reader.size'),"
  + "p=localStorage.getItem('pantopus.reader.paper');if(s&&/^(14|16|18|20)$/.test(s))d.style.setProperty('--aym-size',s+'px');"
  + "if(p&&/^(light|sepia|dark)$/.test(p))d.setAttribute('data-aym-paper',p)}catch(e){}";

// A story's public page, as /news/<state>/<city>/<slug> draws it and /posts/<id> draws it for the story's post: its
// structured data, the public Story Reader and the site's footer. The breadcrumb links a place's page only when the
// server lists it (a place with fewer than three ready briefs has none).
export default async function NewsStoryPage({ data, where }: {
  data: PublicNewsStory;
  where: NewsStoryWhere;
}) {
  // A photo hero is the page's largest thing at every width, phones included (CONTRACT §7b, founder 2026-12-03; it
  // replaces §7a's phone masthead), so its first picture is asked for at the top of the page's <head>. React's preload()
  // (not a <link> of the page's own): React also preloads an <img fetchPriority="high"> by itself in a production page,
  // and two preloads of one picture become one. The outlet's own file is shown, never copied or resized; its box is
  // drawn at its size first, so nothing moves. The same address the hero's <img> loads (safeHttpUrl in StoryHero).
  const hero = data.story.hero;
  const heroPhoto = hero.kind === 'licensed_media'
    ? hero.items.map((item) => safeHttpUrl(item.url)).find((url): url is string => Boolean(url)) ?? null
    : null;
  if (heroPhoto) preload(heroPhoto, { as: 'image', fetchPriority: 'high', referrerPolicy: 'no-referrer' });
  const hubs = hubPathsOf(await fetchNewsSitemap());
  const crumbs = storyCrumbs(where, data.story, hubs);
  const lastLinkedCrumb = [...crumbs].reverse().find((crumb) => crumb.path && crumb.path.startsWith('/news/'));
  const hubPath = lastLinkedCrumb?.path ?? null;
  const appPath = storyAppPath(data.story.id);
  // On a phone, "Open in Pantopus" opens the story's post by the link every store app already claims (/posts/<id>):
  // an app from before the Story Reader shows the post, a newer one opens the Story Reader for it (CONTRACT §3.6).
  const postPath = buildPostPath(data.story.post_id);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(newsStoryLd(data, where, crumbs)) }} />
      {/* The paper and text size this browser kept (the reader's Aa), set before the article is drawn, so a returning
          reader's page doesn't change once it loads. */}
      <script dangerouslySetInnerHTML={{ __html: READER_PREFS_SCRIPT }} />
      {/* The reader gets what it draws, nothing more: not the server's structured data or the addresses it names. */}
      <PublicStoryReader
        story={{ ...data.story, share_url: where.canonical, updated_at: newsStoryModified(data) }}
        brief={data.brief}
        timeline={Array.isArray(data.timeline) ? data.timeline : []}
        sources={data.sources}
        comments={Array.isArray(data.comments) ? data.comments : []}
        relatedStories={Array.isArray(data.related_stories) ? data.related_stories : []}
        conversationStarters={Array.isArray(data.conversation_starters) ? data.conversation_starters : []}
        crumbs={crumbs}
        canonicalUrl={where.canonical}
        canonicalPath={where.path}
        stateCode={where.state.code.toUpperCase()}
        hubPath={hubPath}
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
