'use client';

// Place's Verified neighbors rows on the web (founder decision 2026-11-07), as
// on iOS and Android: "Verified homes nearby" (/app/nearby, the density window
// that was the Nearby tab's Neighborhood segment) and "Invite your neighbors".

import Link from 'next/link';
import { Check, ChevronRight, Inbox, Map as MapIcon, MessageSquarePlus, Share2 } from 'lucide-react';
import { Group, placeHomeQuery } from '@/components/archetypes/place';
import { useNeighborInvite } from '@/components/nearby/useNeighborInvite';

const ROW =
  'flex w-full items-center gap-3 p-4 rounded-2xl bg-app-surface border border-app-border shadow-sm hover:bg-app-hover transition text-left';
const TILE = 'inline-flex items-center justify-center shrink-0 w-11 h-11 rounded-xl bg-app-home-bg text-app-home';

/** A row that opens a page: its picture, its name and what it is for. */
function LinkRow({ href, icon: Icon, title, line, testId }: { href: string; icon: typeof Inbox; title: string; line: string; testId: string }) {
  return (
    <Link href={href} className={ROW} data-testid={testId}>
      <span className={TILE}><Icon size={22} strokeWidth={2} /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15.5px] font-semibold text-app-text -tracking-[0.01em]">{title}</span>
        <span className="block text-[12.5px] text-app-text-muted mt-0.5">{line}</span>
      </span>
      <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
    </Link>
  );
}

/** `messages`: this home is verified, so it can write to homes on its block (`homeId` when it isn't the main one). */
export default function VerifiedNeighborsGroup({ messages = false, homeId = null }: { messages?: boolean; homeId?: string | null }) {
  const { share, copied } = useNeighborInvite();
  return (
    <Group label="Verified homes near you" stack>
      {messages ? (
        <>
          <LinkRow href={`/app/place/neighbor-message${placeHomeQuery(homeId)}`} icon={MessageSquarePlus} title="Message a home near you" line="Send a ready-made note to a home on your block." testId="place-message-home" />
          <LinkRow href="/app/place/neighbor-message/inbox" icon={Inbox} title="Notes from homes near you" line="What verified homes sent you. Never who." testId="place-notes-inbox" />
        </>
      ) : null}
      <Link href="/app/nearby" className={ROW} data-testid="place-verified-homes-nearby">
        <span className={TILE}>
          <MapIcon size={22} strokeWidth={2} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[15.5px] font-semibold text-app-text -tracking-[0.01em]">Verified homes nearby</span>
          <span className="block text-[12.5px] text-app-text-muted mt-0.5">
            How many homes around you have verified, by area. Never who.
          </span>
        </span>
        <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
      </Link>
      <button type="button" onClick={share} className={ROW} data-testid="place-invite-neighbors">
        <span className={TILE}>{copied ? <Check size={22} strokeWidth={2} /> : <Share2 size={22} strokeWidth={2} />}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-[15.5px] font-semibold text-app-text -tracking-[0.01em]">
            {copied ? 'Link copied' : 'Invite homes near you'}
          </span>
          <span className="block text-[12.5px] text-app-text-muted mt-0.5">
            Share a link that shows them their own address first.
          </span>
        </span>
        <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
      </button>
    </Group>
  );
}
