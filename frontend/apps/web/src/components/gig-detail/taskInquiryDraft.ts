import * as api from '@pantopus/api';
import { ProtectedRecoverySlot, type ProtectedRecoverySnapshot } from '../home/tasks/TaskRecoveryStorage';
import { CADENCES } from '../quotes/repeatOffer';
import { stopId } from './gigStopRecovery';

export type Job = {
  gigId: string;
  actorId: string;
  scopeVersion: number;
  updatedAt: string;
  start?: string;
  fixedPrice?: number;
};

export type Preview = Omit<Job, 'scopeVersion'> & { scopeVersion?: number };

export type Business = api.gigs.GigBusinessChoice;
export type Choices = api.gigs.GigOutreach;
type Attempt = { roomId: string; clientMessageId: string };
type Original = { text: string; updatedAt: string; attempt?: Attempt };
export type Saved = ProtectedRecoverySnapshot<Original>;

export function inquirySlot(job: Job, businessId: string) {
  const scope = ['task-inquiry-v1', api.getApiBaseUrl(), job.actorId, job.gigId, String(job.scopeVersion), businessId];
  return new ProtectedRecoverySlot<Original>(scope, (raw): raw is Original => {
    const entry = raw as Original;
    return !!entry && typeof entry.text === 'string' && entry.text.length <= 1000 && !!entry.text.trim()
      && typeof entry.updatedAt === 'string' && Number.isFinite(Date.parse(entry.updatedAt))
      && (entry.attempt === undefined || (stopId(entry.attempt?.roomId) && stopId(entry.attempt?.clientMessageId)));
  });
}

/** What a person says about a cleaning. Kept for the next business, so that everyone is asked the same thing. */
export type CleaningScope = { rooms: string; often: string };
export const ONE_VISIT = 'One visit';
export const HOW_OFTEN = [ONE_VISIT, ...CADENCES];

function cleaningWords({ rooms, often }: CleaningScope) {
  const what = rooms.trim().replace(/[\s.]+$/, '');
  const visits = often === ONE_VISIT ? ' It’s for one visit.'
    : often ? ` I’d like it ${often.charAt(0).toLowerCase() + often.slice(1)}, and we’d agree on each visit after the first.` : '';
  return (what ? ` What to clean: ${what}.` : '') + visits;
}

// Start with a service label and the public terms only. Never copy the free-form Task,
// access instructions, exact location, private ceiling or another person's reply.
export function draftQuestion(job: Job, service: string, scope?: CleaningScope) {
  const day = job.start && Number.isFinite(Date.parse(job.start))
    ? ' on ' + new Date(job.start).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : '';
  const price = typeof job.fixedPrice === 'number' && job.fixedPrice > 0 && Number.isFinite(job.fixedPrice)
    ? ' for ' + job.fixedPrice.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }) : '';
  const ask = `Hi! Could you help with ${service.toLowerCase()}${day}${price}?`;
  if (!scope?.rooms.trim() && !scope?.often) return `${ask} Please let me know the full price and what’s included.`;
  return ask + cleaningWords(scope) + (scope.often && scope.often !== ONE_VISIT
    ? ' Please let me know the full price of the first visit, the price of each visit after it, and what is and isn’t included.'
    : ' Please let me know the full price, and what is and isn’t included.');
}

export function sameTask(job: Preview, result: Choices, session?: string) {
  return result.gigId === job.gigId && result.actorId === job.actorId && Number.isSafeInteger(result.scopeVersion)
    && result.scopeVersion > 0 && (job.scopeVersion === undefined || result.scopeVersion === job.scopeVersion)
    && result.updatedAt === job.updatedAt && /^[a-f0-9]{64}$/.test(result.sessionScope)
    && (session === undefined || result.sessionScope === session);
}

export const requestFor = (job: Job, businessUserId: string) => ({
  gigId: job.gigId, scopeVersion: job.scopeVersion, businessUserId,
});

export async function sendQuestion(job: Job, businessId: string, text: string, attempt: Attempt) {
  const { message } = await api.chat.sendMessage({
    ...attempt, messageText: text, messageType: 'text', quoteRequest: requestFor(job, businessId),
  });
  const echoed = message as typeof message & { client_message_id?: string };
  if (stopId(message.id) && message.user_id === job.actorId && message.room_id === attempt.roomId
    && echoed.client_message_id === attempt.clientMessageId && message.type === 'text' && !message.deleted_at
    && message.message_text === text && Number.isFinite(Date.parse(message.created_at))) return message;
  throw new Error('The original message could not be confirmed.');
}
