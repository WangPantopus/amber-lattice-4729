// Today → Around you with one story open in the Story Reader (Around you Magazine, 2026-12-02): the Today screen, which
// reads the story from this address (lib/aroundYou.ts storyIdFromPath). Notifications, the At home briefing rows and the
// apps' universal links open stories here.
import FirstContent, { type FirstContentSearchParams } from '@/components/first-content/FirstContent';
import HubTodayPage from '../../../hub/today/page';

export default function TodayStoryPage({ searchParams }: { searchParams: FirstContentSearchParams }) {
  return <FirstContent route="/app/today" searchParams={searchParams}><HubTodayPage /></FirstContent>;
}
