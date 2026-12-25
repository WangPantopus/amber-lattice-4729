'use client';

import { RowsWaiting, PageFrame } from '@/components/takenCareOf/parts';
import { useAnyDeal } from '@/lib/takenCareOf';
import { useDeal } from './DealView';
import FindWork from './FindWork';
import FindItem from './items/FindItem';
import PlanWeekend from './learn/PlanWeekend';
import RepeatTasks from './learn/RepeatTasks';
import { dealPath } from './paths';

/** The form a search is changed in: which one is only known once it has been read. */
export default function EditDeal({ id }: { id: string }) {
  const read = useDeal(id, useAnyDeal().on);
  const role = read.data?.role as string | undefined;
  if (!role && !read.isError) return <PageFrame title="Change search" back={dealPath(id)} testId="editDeal.screen"><RowsWaiting rows={4} label="Loading" /></PageFrame>;
  if (role === 'poster') return <RepeatTasks id={id} />;
  if (role === 'helper' && read.data?.terms.plan) return <PlanWeekend id={id} />;
  return role === 'buyer' ? <FindItem id={id} /> : <FindWork id={id} />;
}
