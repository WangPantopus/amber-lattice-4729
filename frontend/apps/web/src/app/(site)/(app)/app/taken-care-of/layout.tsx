// Taken care of (while `taken_care_of` is on). The layout draws the list and the opened thing, from the address, so the
// list stays where it was when one opens beside it.
import TakenCareOf from '@/components/takenCareOf/TakenCareOf';

export const metadata = { title: 'Taken care of' };

export default function TakenCareOfLayout({ children }: { children: React.ReactNode }) {
  return <><TakenCareOf />{children}</>;
}
