import type { ai } from '@pantopus/api';
import { LOOKS } from '@/components/dayHelp/looks';
import { DayCard } from '@/components/dayHelp/RightNow';
import { webPathForAppLink } from '@/lib/appLinks';

/** Today, while away: one line about home. */
export default function AtHome({ away }: { away: NonNullable<ai.NeedsYouToday['away']> }) {
  return <div data-testid="today.atHome"><DayCard look={LOOKS.home} title={away.title} line={away.line} href={webPathForAppLink(away.link) ?? undefined} /></div>;
}
