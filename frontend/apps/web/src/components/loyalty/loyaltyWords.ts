import type { LoyaltySummary } from '@pantopus/api/endpoints/loyalty';

/** "$5.00 off after 9 orders" */
export const dealText = (program: Pick<LoyaltySummary, 'reward_text' | 'target_text'>) => `${program.reward_text} after ${program.target_text}`;

export const rewardsText = (count: number) => (count === 1 ? '1 reward ready' : `${count} rewards ready`);
