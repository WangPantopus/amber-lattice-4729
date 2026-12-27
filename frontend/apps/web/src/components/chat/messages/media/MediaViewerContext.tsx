'use client';

import dynamic from 'next/dynamic';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import PdfLightbox from '../../PdfLightbox';
import type { MediaItem } from './mediaItems';
import type { MediaSource } from './MediaViewer';

const MediaViewer = dynamic(() => import('./MediaViewer'), { ssr: false });

type Open = { media: MediaItem[]; at: number; source: MediaSource } | { pdf: { url: string; title: string }; source: MediaSource };
const Context = createContext<(open: Open) => void>(() => {});
export const useOpenMedia = () => useContext(Context);

/** What is open full screen over a conversation. It belongs to the list, which drops rows that scroll away. */
export function MediaViewerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const value = useMemo(() => setOpen, []);
  return (
    <Context.Provider value={value}>
      {children}
      {open && 'media' in open && <MediaViewer items={open.media} startAt={open.at} {...open.source} onClose={close} />}
      {open && 'pdf' in open && <PdfLightbox messageId={open.source.messageId} currentUserId={open.source.accountId} roomId={open.source.roomId}
        url={open.pdf.url} title={open.pdf.title} onClose={close} />}
    </Context.Provider>
  );
}
