import { post } from '../client';

/** Writes to the team: it goes out as an email, and the answer comes by email. */
export async function sendFeedback(message: string, category: 'feedback' | 'problem' = 'feedback'): Promise<void> {
  await post('/api/support/feedback', { category, message, platform: 'web' }, { suppressDevErrorOverlay: true });
}
