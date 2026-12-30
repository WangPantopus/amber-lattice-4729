// What was typed on /pickup comes here and not into the page's address: the address gets the town or the ZIP that it was, and nothing else of it.

import { NextResponse, type NextRequest } from 'next/server';
import { pickupPlace } from '@/lib/site/pickupPlace';

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const said = (key: string) => String(form?.get(key) ?? '').trim();
  const place = await pickupPlace(said('near'));
  const asked = { ...(typeof place === 'string' ? { ask: place } : place), day: said('day').slice(0, 10), q: said('q').slice(0, 60) };
  const to = new URLSearchParams(Object.entries(asked).filter(([, value]) => value));
  // The path alone: behind the proxy the request's own host isn't the site's.
  return new NextResponse(null, { status: 303, headers: { Location: `/pickup?${to}`, 'Cache-Control': 'no-store' } });
}
