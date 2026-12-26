import { redirect } from 'next/navigation';

/**
 * The appeal packet's own page until December 26, 2026, which the money card of older app builds and payment pages opened before
 * then still point to. It is part of Tax appeal now: Stripe's `packet_session` and `packet_cancelled` go along.
 */
export default async function AppealPacketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const query = new URLSearchParams({ home: id });
  for (const [name, value] of Object.entries(await searchParams)) if (typeof value === 'string' && name !== 'home') query.set(name, value);
  redirect(`/app/tax-appeal?${query}`);
}
