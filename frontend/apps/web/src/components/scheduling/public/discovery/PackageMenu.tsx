// The booking page's session packages: each row opens the page where it is bought
// (/book/:slug/packages/:id). Drawn as the service rows above it; server-safe.

import Link from "next/link";
import { ChevronRight, Ticket } from "lucide-react";
import type { PublicPackage } from "@pantopus/types";
import { formatCents } from "@/components/scheduling/packages/money";

export default function PackageMenu({
  slug,
  packages,
}: {
  slug: string;
  packages: PublicPackage[];
}) {
  return (
    <section className="flex flex-col gap-2.5 px-4 pt-5">
      <h2 className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-app-text-secondary">
        Packages
      </h2>
      {packages.map((pkg) => (
        <Link
          key={pkg.id}
          href={`/book/${encodeURIComponent(slug)}/packages/${pkg.id}`}
          className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-3 py-3 shadow-sm transition-colors hover:bg-app-hover"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-app-surface-sunken text-app-text-secondary">
            <Ticket className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-sm font-semibold text-app-text">
              {pkg.name}
            </span>
            <span className="mt-1 block break-words text-xs font-medium text-app-text-secondary">
              {pkg.sessions_count} {pkg.sessions_count === 1 ? "session" : "sessions"} ·{" "}
              {pkg.price_cents > 0 ? formatCents(pkg.price_cents, pkg.currency) : "Free"}
              {pkg.event_type ? ` · ${pkg.event_type.name}` : ""}
            </span>
          </span>
          <ChevronRight
            className="h-[18px] w-[18px] shrink-0 text-app-text-muted"
            aria-hidden
          />
        </Link>
      ))}
    </section>
  );
}
