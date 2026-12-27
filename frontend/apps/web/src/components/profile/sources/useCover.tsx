'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as api from '@pantopus/api';
import type { ProfileCover, ProfilePage } from '@pantopus/api';
import ProfileAvatar from '@/components/profile/public/atoms/ProfileAvatar';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import CoverEditor from './CoverEditor';
import CoverViewer from './CoverViewer';

const LG_UP = '(min-width: 1024px)';

/** The top's height with a picture in it: taller than the sky, near the shape the phone apps show it in. */
export const COVER_HEIGHT = 'h-[max(9.5rem,min(44vw,19rem,45vh))] lg:h-auto lg:min-h-[11rem]';

type Step = 'view' | 'edit';
const stepNow = (): Step | null => {
  const step = new URLSearchParams(window.location.search).get('picture');
  return step === 'view' || step === 'edit' ? step : null;
};
const addressAt = (step: Step | null) => {
  const params = new URLSearchParams(window.location.search);
  if (step) params.set('picture', step); else params.delete('picture');
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
};
/** How many steps of the browser's history this page has added for the picture. */
const depthNow = () => Number((window.history.state as { pictureDepth?: number } | null)?.pictureDepth) || 0;

/**
 * The picture at the top of a profile: what the top shows, and what a tap on it opens. Anyone opens the whole picture
 * (`?picture=view`, so the browser's Back closes it); on their own page (`owner`) a person also sets it up, changes,
 * adjusts and removes it (`?picture=edit`, where Back asks before it drops anything).
 */
export function useCover({ page, own, owner, firstName, name, ready, onChanged }: {
  page: ProfilePage;
  /** The person's own page, not a preview of it. */
  own: boolean;
  /** `own`, once it can be changed here. */
  owner: boolean;
  firstName: string;
  name: string;
  ready: boolean;
  onChanged: (() => void) | null;
}) {
  const header = page.header;
  // What was just saved shows at once, until the page has read itself again.
  const [saved, setSaved] = useState<{ page: ProfilePage; cover: ProfileCover | null } | null>(null);
  const cover = saved && saved.page === page ? saved.cover : header.cover ?? null;
  const [failed, setFailed] = useState<string | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [edit, setEdit] = useState<{ file: File | null; top: { shape: number; mark: number } } | null>(null);
  const [removing, setRemoving] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  /** The placing window's own question: true when it holds something, and is now asking. */
  const asks = useRef<(() => boolean) | null>(null);

  // The top's shape with a picture in it (COVER_HEIGHT), also while the flatter sky is still there.
  const topNow = () => {
    const width = headerRef.current?.clientWidth || 390;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const wide = window.matchMedia(LG_UP).matches;
    const height = wide ? 11 * rem : Math.max(9.5 * rem, Math.min(0.44 * window.innerWidth, 19 * rem, 0.45 * window.innerHeight));
    return { shape: width / height, mark: (wide ? 176 : 140) / width };
  };
  const go = (next: Step) => {
    window.history.pushState({ ...window.history.state, pictureDepth: depthNow() + 1 }, '', addressAt(next));
    setStep(next);
  };
  const leave = () => {
    if (depthNow() > 0) { window.history.back(); return; }
    window.history.replaceState(window.history.state, '', addressAt(null));
    setStep(null);
  };
  const leaveAll = () => {
    asks.current = null;
    const depth = depthNow();
    if (depth > 0) { window.history.go(-depth); return; }
    window.history.replaceState(window.history.state, '', addressAt(null));
    setStep(null);
  };

  const follow = useRef(() => {});
  follow.current = () => {
    const next = stepNow();
    if (step === 'edit' && next !== 'edit' && asks.current?.()) { go('edit'); return; }
    if (next === 'edit') {
      if (!owner) { window.history.replaceState(window.history.state, '', addressAt(null)); setStep(null); return; }
      if (step !== 'edit') setEdit({ file: null, top: topNow() });
    }
    setStep(next);
  };
  useEffect(() => {
    const onPop = () => follow.current();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Opened from its address (a reload, a sent link), once the page is this viewer's own.
  const arrived = useRef(false);
  useEffect(() => {
    if (!ready || arrived.current) return;
    arrived.current = true;
    if (stepNow()) follow.current();
  }, [ready]);

  const openEditor = (file: File | null) => { setEdit({ file, top: topNow() }); go('edit'); };
  const open = () => { if (cover) go('view'); else if (owner) openEditor(null); };
  const remove = async () => {
    const yes = await confirmStore.open({
      title: 'Remove this picture?', description: 'The top of your profile goes back to how it was before you added one.',
      confirmLabel: 'Remove picture', variant: 'destructive',
    });
    if (!yes) return;
    setRemoving(true);
    try {
      await api.profilePage.removeCover();
      leaveAll();
      setSaved({ page, cover: null });
      onChanged?.();
    } catch {
      toast.error('Couldn’t remove it. Check your connection and try again.');
    } finally {
      setRemoving(false);
    }
  };
  const onFail = useCallback(() => setFailed(cover?.url ?? null), [cover?.url]);

  const dialogs: ReactNode = (
    <>
      {cover && (step === 'view' || (step === 'edit' && edit)) ? (
        <CoverViewer
          cover={cover}
          label={own ? 'Your picture at the top' : `${firstName}’s picture at the top`}
          busy={removing}
          own={owner ? { onFile: openEditor, onAdjust: () => openEditor(null), onRemove: () => { void remove(); } } : null}
          onClose={leave}
        />
      ) : null}
      {owner && step === 'edit' && edit ? (
        <CoverEditor
          current={cover}
          file={edit.file}
          top={edit.top}
          portrait={(size) => <ProfileAvatar name={header.name?.trim() ? name : null} photoUrl={header.portrait_url} seed={String(header.user_id || '')} size={size} />}
          name={name}
          asks={asks}
          onClose={leave}
          onSaved={(next) => { setSaved({ page, cover: next }); leaveAll(); onChanged?.(); }}
        />
      ) : null}
    </>
  );
  return {
    headerRef,
    cover,
    /** The picture to draw; one that can't be opened leaves the sky in its place. */
    shown: cover && failed !== cover.url ? cover : null,
    onFail,
    /** A tap on the top does something: the picture there, or setting one up. */
    opens: Boolean(cover) || owner,
    label: !cover ? 'Add a picture to the top of your profile' : own ? 'Open your picture at the top' : `Open ${firstName}’s picture at the top`,
    open,
    dialogs,
  };
}
