import { Suspense } from 'react';
import type { Metadata } from 'next';
import SavedScreen from '@/components/saved/SavedScreen';

export const metadata: Metadata = { title: 'Saved', robots: { index: false, follow: false } };

export default function SavedPage() {
  return <Suspense><SavedScreen /></Suspense>;
}
