/** The learning pages' addresses (contract 10, section 11). None of them says what was learned. */
export const LEARNING_PATH = '/app/settings/memory/learning';
export const PLAN_PATH = '/app/deals/plan-weekend';
export const REPEAT_TASKS_PATH = '/app/deals/repeat-tasks';
export const preferencePath = (memoryId: string): string => `/app/settings/memory/${encodeURIComponent(memoryId)}`;
