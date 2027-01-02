'use client';

import { useParams, useRouter } from 'next/navigation';
import { AIAssistantView } from '@/components/ai-assistant';
import { businessDashboardPath } from '@/components/business/workspaceTabs';

/**
 * Ask Pantopus inside one business (Business Mode, from its Home). The address says which; the server says what this
 * person may ask there. Keyed by it: what is typed or said for one business is never in the box of another.
 */
export default function BusinessAskPage() {
  const id = String(useParams<{ id: string }>()?.id ?? '').toLowerCase();
  const router = useRouter();
  if (!id) return null;
  return (
    <>
      <h1 className="sr-only">Ask Pantopus for this business</h1>
      <div className="h-[calc(100dvh-3.5rem)] min-h-0">
        <AIAssistantView key={id} businessId={id} onBack={() => router.push(businessDashboardPath(id))} />
      </div>
    </>
  );
}
