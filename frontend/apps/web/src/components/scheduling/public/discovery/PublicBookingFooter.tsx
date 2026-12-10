// C5 — public booking footer: the "Powered by Pantopus" wordmark. Presentational + server-safe.

import Link from "next/link";
import { CalendarClock } from "lucide-react";

export default function PublicBookingFooter() {
  return (
    <footer className="flex flex-col items-center px-4 pb-8 pt-6">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-app-text-muted hover:text-app-text-secondary"
      >
        <CalendarClock className="h-3 w-3" aria-hidden />
        <span className="text-[11px] font-semibold tracking-wide">
          Powered by Pantopus
        </span>
      </Link>
    </footer>
  );
}
