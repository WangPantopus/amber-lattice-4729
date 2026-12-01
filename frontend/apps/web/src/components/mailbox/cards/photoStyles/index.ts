'use client';

// The decorated photo-card styles' door (photo-styles contract, section 4): the styles themselves (styles.json, their
// fonts, the renderer) are one lazy chunk, loaded only where a front has a style or the studio offers them, so no other
// card, page or route grows. This file stays tiny: it is part of every route that draws a photo card.

import { useEffect, useState } from 'react';

export type StyleKit = typeof import('./kit');

let kit: StyleKit | null = null;
let loading: Promise<StyleKit> | null = null;

/** Loads the styles once; later calls share the same load. A failed load is tried again next time. */
export function loadPhotoStyles(): Promise<StyleKit> {
  if (!loading) {
    loading = import('./kit').then((m) => { kit = m; return m; });
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/** The styles once loaded (null meanwhile), asked for only while `want`; `failed` when they couldn't be loaded. */
export function usePhotoStyles(want: boolean): { kit: StyleKit | null; failed: boolean } {
  const [state, setState] = useState<{ kit: StyleKit | null; failed: boolean }>({ kit, failed: false });
  useEffect(() => {
    if (!want || state.kit) return undefined;
    let live = true;
    loadPhotoStyles().then((m) => { if (live) setState({ kit: m, failed: false }); }, () => { if (live) setState({ kit: null, failed: true }); });
    return () => { live = false; };
  }, [want, state.kit]);
  return want ? { kit: state.kit ?? kit, failed: state.failed } : { kit: null, failed: false };
}

/** A style id as the server and drafts carry it (styles.json's ids), before the styles are loaded. */
export const isStyleId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{2,24}$/.test(value);
