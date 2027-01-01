import type { blocks } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';

/**
 * After a block, when the two still have a task together: says so and offers the way out of it. Answers the task's page
 * when they want it, else null. The same words wait on the task and among the notices.
 */
export async function offerTaskAfterBlock(tasks: blocks.BlockedTask[] | undefined): Promise<string | null> {
  const task = tasks?.[0];
  if (!task) return null;
  const more = tasks.length > 1 ? ` (You have ${tasks.length} tasks together.)` : '';
  const yes = await confirmStore.open({ title: 'You still have a task together', description: `${task.line}${more}`, confirmLabel: task.label, cancelLabel: 'Not now' });
  return yes ? `/app/gigs/${task.id}` : null;
}
