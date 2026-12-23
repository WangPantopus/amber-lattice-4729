import type { CSSProperties } from 'react';
import { TABLE_ART } from './cardArt';
import styles from './Stamp.module.css';

/** A stamp of the sheet (the server's `stamp`). The pencil's foot takes a few words: what someone typed, or whose words go on it. */
export default function Stamp({ file, words, className = '' }: { file: string; words?: string; className?: string }) {
  return (
    <span className={`${styles.stamp} ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${TABLE_ART}${file}`} alt="" width={242} height={300} />
      {words ? <i aria-hidden="true" style={{ '--letters': Math.max(9, Math.min(24, [...words].length)) } as CSSProperties}>{words}</i> : null}
    </span>
  );
}
