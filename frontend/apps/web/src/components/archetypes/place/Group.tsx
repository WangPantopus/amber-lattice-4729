// ============================================================
// Place — GROUP. An overline label over a vertical stack of cards.
// The presentation layer that composes contract sections into the
// curated dashboard groups (Today, Your home, Risk & readiness, …).
// ============================================================

import type { ReactNode } from 'react';
import Overline from '../primitives/Overline';

export interface GroupProps {
  label: ReactNode;
  children: ReactNode;
  className?: string;
  /** Keep the vertical stack at every width. For a column no wider than a
   *  phone (the address preview, max 540 px), where cards paired 2-across get
   *  ~245 px each and their titles clip under the chips. */
  stack?: boolean;
}

export default function Group({ label, children, className = '', stack = false }: GroupProps) {
  return (
    <div className={`mb-6 ${className}`}>
      <Overline as="div" className="px-0.5 mb-2 tracking-[0.08em] text-app-text-muted">
        {label}
      </Overline>
      {/* The designed vertical stack; cards pair up 2-across from xl. At lg the
          sidebar and the section rail leave a column too narrow for two. A lone
          card — or the odd one out at the end — spans the full row so the grid
          never leaves a hole. */}
      <div
        className={
          stack
            ? 'flex flex-col gap-2'
            : 'flex flex-col gap-2 xl:grid xl:grid-cols-2 xl:gap-2.5 xl:items-stretch xl:[&>:only-child]:col-span-2 xl:[&>:last-child:nth-child(odd)]:col-span-2'
        }
      >
        {children}
      </div>
    </div>
  );
}
