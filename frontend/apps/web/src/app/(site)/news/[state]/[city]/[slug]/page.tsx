// ─────────────────────────────────────────────────────────────────────────────
// /news/<state>/<city>/<slug>: a story's public page (Around you Magazine, founder 2026-12-02), readable signed out.
// The Story Reader drawn on the server from the backend's public answer (only a story whose brief is ready; any other
// address is a 404), with its NewsArticle structured data and its own share picture. A state's own stories are under
// the city 'statewide'. Built on first visit and kept a minute, like the answer it is drawn from.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import NewsStoryPage from '../../../_components/NewsStoryPage';
import {
  fetchNewsStory, isNewsSlug, newsState, newsStoryMetadata, newsStoryWhere, newsStoryWhereOfAnswer, type NewsStoryWhere,
} from '@/lib/site/news';

export const revalidate = 60;
export const dynamicParams = true;

// Built on first visit, not at deploy: the backend decides which stories have a page.
export function generateStaticParams() {
  return [];
}

type Params = { params: Promise<{ state: string; city: string; slug: string }> };

/** The address's story, checked; `lower` is set when the address only differs from its own by capital letters. */
async function addressOf(params: Params['params']): Promise<{ where: NewsStoryWhere | null; lower: string | null }> {
  const parts = await params;
  const asked = [parts.state, parts.city, parts.slug];
  const [state, city, slug] = asked.map((part) => part.toLowerCase());
  const known = newsState(state);
  if (!known || !isNewsSlug(city) || !isNewsSlug(slug)) return { where: null, lower: null };
  const where = newsStoryWhere(known, city, slug);
  return { where, lower: asked.join('/') === [state, city, slug].join('/') ? null : where.path };
}

// The canonical link is https://pantopus.com and this page's own path, as on every public page: never the address the
// server names (it says the web address it was configured with, which is the rig's or staging's outside production).

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { where } = await addressOf(params);
  const data = where ? await fetchNewsStory(where.state.code, where.city, where.slug) : null;
  if (!where || !data) return { title: { absolute: 'Story not found | Pantopus' }, robots: { index: false, follow: true } };
  return newsStoryMetadata(data, where);
}

export default async function NewsStoryRoute({ params }: Params) {
  const { where, lower } = await addressOf(params);
  if (!where) notFound();
  if (lower) permanentRedirect(lower);
  const data = await fetchNewsStory(where.state.code, where.city, where.slug);
  if (!data) notFound();
  // One address per story: a story the server files under another place is sent to its own page.
  const own = newsStoryWhereOfAnswer(data);
  if (own && own.path !== where.path) permanentRedirect(own.path);
  return <NewsStoryPage data={data} where={where} pagePath={where.path} />;
}
