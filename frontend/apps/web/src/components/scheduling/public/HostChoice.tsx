"use client";

// Choosing who does a business's service, where the server says two or more people share it out (first names, and ids
// that mean nothing anywhere else). "Anyone" is the first choice and asks for nobody.

import clsx from "clsx";
import type { PublicBookingHost } from "@pantopus/types";
import { pillarTokens, type Pillar } from "@/components/scheduling";

export default function HostChoice({
  hosts,
  value,
  onChange,
  pillar,
}: {
  hosts: PublicBookingHost[];
  /** The chosen person's id, or null for anyone. */
  value: string | null;
  onChange: (id: string | null) => void;
  pillar: Pillar;
}) {
  if (hosts.length < 2) return null;
  const tk = pillarTokens(pillar);
  return (
    <fieldset data-testid="host-choice">
      <legend className="mb-2 px-0.5 text-xs font-semibold text-app-text-secondary">Who would you like?</legend>
      <div className="flex flex-wrap gap-2">
        {[{ id: null, name: "Anyone", avatar_url: null }, ...hosts].map((host) => {
          const on = value === host.id;
          return (
            <button
              key={host.id ?? "anyone"}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(host.id)}
              className={clsx(
                "flex h-10 items-center gap-2 rounded-full border px-3.5 text-[13px] font-semibold transition",
                on ? clsx(tk.bg, tk.textOn, "border-transparent") : "border-app-border bg-app-surface text-app-text hover:bg-app-hover",
              )}
            >
              {host.avatar_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={host.avatar_url} alt="" className="-ml-1.5 h-6 w-6 rounded-full object-cover" />
              )}
              {host.name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
