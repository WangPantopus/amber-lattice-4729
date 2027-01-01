"use client";

// Error + retry for the public discovery pages when the server-side page read
// fails unexpectedly (429 / 5xx / network). Retry re-runs the server render via
// router.refresh(). Calm, centered, mirrors the W0 state chrome.

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Clock3 } from "lucide-react";

export default function PublicErrorState({
  status,
  message = "We couldn't load this page. Please try again.",
}: {
  status?: number;
  message?: string;
}) {
  const router = useRouter();
  const [checking, startTransition] = useTransition();
  const limited = status === 429;
  const Icon = limited ? Clock3 : AlertTriangle;
  // Refresh only the current read. Keep the original time, host and source
  // in the URL. Never submit a booking or offer an unverified alternative.
  return (
    <main className="flex min-h-screen items-center justify-center bg-app px-6 py-16 text-app">
      <div className="w-full max-w-md text-center">
        <div className={`mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl ${
          limited ? "bg-primary-50 text-primary-700" : "bg-app-error-bg text-app-error"
        }`}>
          <Icon className="h-7 w-7" aria-hidden />
        </div>
        <h1 className="text-lg font-bold text-app-text-strong">
          {limited ? "Give the calendar a minute" : "Something went wrong"}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-app-text-secondary">
          {limited
            ? "Too many requests came in at once. Stay on this page and check again in about a minute. Checking won’t book a time."
            : message}
        </p>
        <button
          type="button"
          disabled={checking}
          aria-busy={checking}
          onClick={() => startTransition(() => router.refresh())}
          className="mt-6 rounded-lg border border-app-border bg-app-surface px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover"
        >
          {checking ? "Checking…" : limited ? "Check again" : "Try again"}
        </button>
      </div>
    </main>
  );
}
