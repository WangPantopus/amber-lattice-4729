// "Orders, bookings & rewards" (navigation simplification, spec 2.4): everything a person has with businesses, in five
// segments (?tab=active|orders|bookings|receipts|rewards). The older addresses open it on their segment (middleware).
import ActivityHub from '@/components/activity/ActivityHub';

export const metadata = {
  title: 'Orders, bookings & rewards',
};

export default function ActivityPage() {
  return <ActivityHub />;
}
