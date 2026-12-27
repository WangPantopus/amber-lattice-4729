'use client';

// ============================================================
// The 70-second launch film, in a native <dialog>: a button that opens it, and the player. Nothing is fetched until
// someone opens it (the dialog and its video are mounted on the first open); the film then plays with sound and
// controls. Escape, the close button or a click outside the frame closes it and pauses the film, and the focus goes
// back to the button that opened it.
// ============================================================

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import styles from './homeShell.module.css';

/** public/home: the film and its poster (see public/home/README.md). */
const FILM_SRC = '/home/film.mp4';
const FILM_POSTER = '/home/film-poster.jpg';

export function FilmModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
      video.current?.play()?.catch(() => {});
    } else if (!open && d.open) {
      video.current?.pause();
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={styles.film}
      aria-labelledby={titleId}
      // Escape closes a modal dialog by itself; this keeps the state in step.
      onClose={() => {
        video.current?.pause();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.filmBar}>
        <strong id={titleId}>The Pantopus film · 70 s</strong>
        <button type="button" className={styles.filmClose} onClick={onClose} aria-label="Close the film">
          ✕
        </button>
      </div>
      <video ref={video} className={styles.filmVideo} src={FILM_SRC} poster={FILM_POSTER} controls playsInline preload="none" />
    </dialog>
  );
}

/** "Watch the film" anywhere on the page. `look`: the hero's round play mark, or a ghost button. */
export default function FilmButton({ label = 'Watch the film · 70 s', look = 'play' }: { label?: string; look?: 'play' | 'ghost' }) {
  // Mounted on the first open and kept, so a second open resumes where the film was.
  const [armed, setArmed] = useState(false);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={look === 'play' ? styles.play : styles.ghostBtn}
        aria-haspopup="dialog"
        onClick={() => {
          setArmed(true);
          setOpen(true);
        }}
      >
        {look === 'play' ? <i aria-hidden="true" /> : null}
        {label}
      </button>
      {armed ? <FilmModal open={open} onClose={close} /> : null}
    </>
  );
}
