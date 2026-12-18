import type { ProfileLinkCard } from '@pantopus/api';

// Proving a link by signing in to its site happens in a tab of its own (/app/link-proof): it tells this site's other
// tabs how it ended, so a piece still open in its editor shows it without a reload.
const CHANNEL = 'pantopus-link-proof';

export type LinkProofResult = { link: string; card: ProfileLinkCard; error: null } | { link: string; card: null; error: string };

export function tellLinkProof(result: LinkProofResult): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(result);
  channel.close();
}

export function onLinkProof(hear: (result: LinkProofResult) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<LinkProofResult>) => { if (event.data?.link) hear(event.data); };
  return () => channel.close();
}
