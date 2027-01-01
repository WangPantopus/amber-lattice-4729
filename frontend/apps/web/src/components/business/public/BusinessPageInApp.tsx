'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import BusinessPublicPageClient from '@/app/(site)/b/[username]/BusinessPublicPageClient';
import type { PublicBusinessPayload } from '@/lib/site/business';
import { doorwayHref } from '@/lib/doorway';

/** A business's public page for somebody signed in: the same page, in the app's frame, with Back to where they came from. */
export default function BusinessPageInApp({ username, slug, initialData }: { username: string; slug?: string; initialData: PublicBusinessPayload | null }) {
  const router = useRouter();
  // Opened fresh (a shared link), there is nothing behind it in this tab: Back is then the businesses near them.
  const [behind, setBehind] = useState(true);
  useEffect(() => setBehind(window.history.length > 1), []);
  return (
    <>
      <div className="border-b border-app-border bg-app-surface">
        <div className="mx-auto max-w-4xl px-2 sm:px-4">
          <button
            type="button"
            onClick={() => (behind ? router.back() : router.push(doorwayHref()))}
            data-testid="business-page-back"
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-app-text-secondary hover:text-app-text"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" /> {behind ? 'Back' : 'Order, book & shop'}
          </button>
        </div>
      </div>
      <BusinessPublicPageClient username={username} initialSlug={slug} initialData={initialData} />
    </>
  );
}
