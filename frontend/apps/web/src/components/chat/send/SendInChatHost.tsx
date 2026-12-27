'use client';

import dynamic from 'next/dynamic';
import { useSyncExternalStore } from 'react';
import { shareStore } from './share-store';

const SendInChat = dynamic(() => import('./SendInChat'), { ssr: false });

/** Mounted once, at the app's root. The dialog's own code loads the first time something is shared. */
export default function SendInChatHost() {
  return useSyncExternalStore(shareStore.subscribe, shareStore.snapshot, () => null) ? <SendInChat /> : null;
}
