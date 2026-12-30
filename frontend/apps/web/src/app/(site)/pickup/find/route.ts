// What was typed on /pickup comes here and not into the page's address: the address gets the town that was found, or a ZIP, and nothing else of it.

import { NextResponse, type NextRequest } from 'next/server';
import { fetchBizJson } from '@/lib/site/business';
import { townOnly } from '@/lib/site/townOnly';

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const said = (key: string) => String(form?.get(key) ?? '').trim();
  const to = new URLSearchParams();
  const go = (place: Record<string, string>) => {
    for (const [key, value] of Object.entries({ ...place, day: said('day').slice(0, 10), q: said('q').slice(0, 60) })) if (value) to.set(key, value);
    // The path alone: behind the proxy the request's own host isn't the site's.
    return new NextResponse(null, { status: 303, headers: { Location: `/pickup?${to}`, 'Cache-Control': 'no-store' } });
  };
  const town = townOnly(said('near'));
  if (!town) return go({ ask: 'town' });
  if (/^\d{5}$/.test(town)) return go({ near: town });
  const { data, status } = await fetchBizJson<{ area: string | null }>(`/api/businesses/items/to-pick-up?${new URLSearchParams({ near: town, only: 'place' })}`, 0);
  if (data?.area) return go({ near: data.area });
  return go({ ask: status === 400 || status === 404 ? 'unknown' : 'later' });
}
