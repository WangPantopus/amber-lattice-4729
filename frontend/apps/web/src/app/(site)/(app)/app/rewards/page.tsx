'use client';

import ActivityHub from '@/components/activity/ActivityHub';

// "Rewards" (Phase C1) is the Rewards segment of "Orders, bookings & rewards" now (navigation simplification,
// 2026-12-20): the middleware sends this address there (#gift-cards still lands on the gift cards). Drawn here as well,
// on that segment, should it ever be reached. The cards live in components/activity/RewardsList.
export default function RewardsPage() {
  return <ActivityHub initialTab="rewards" />;
}
