import type { ReactNode } from "react";
import clsx from "clsx";

/** A page's own buttons, pinned along the bottom, above the phone's tab bar. The round "+" stays off such a page (UnifiedFAB). */
export default function Dock({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "sticky bottom-[var(--fab-lift,0px)] z-20 mt-6 flex flex-wrap gap-2.5 border-t border-app-border bg-app-surface/95 py-3 backdrop-blur-md",
        className,
      )}
    >
      {children}
    </div>
  );
}
