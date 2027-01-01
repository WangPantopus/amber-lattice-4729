'use client';

import { PhoneCall, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing } from 'lucide-react';
import { callPerson, useCallable } from './CallButton';
import type { ChatMessageView } from '@/components/chat/messages/types';

/** A call's part of a chat message's metadata, which only the server writes. */
export interface CallMetadata {
  kind: 'voice_call';
  state?: 'ringing' | 'active' | 'ended';
  outcome?: string;
  seconds?: number;
  caller_id?: string;
  callee_id?: string;
}

export const isCall = ({ type, metadata }: ChatMessageView) => type === 'system' && metadata.kind === 'voice_call';

export function lengthWords(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

/** What the line says, for the one who called or the one called. The same words as in the apps. */
export function callWords(call: CallMetadata, isMine: boolean): string {
  if (call.state === 'ringing') return isMine ? 'Calling…' : 'Calling you…';
  if (call.state === 'active') return 'Voice call, going on now';
  switch (call.outcome) {
    case 'answered': return call.seconds ? `Voice call, ${lengthWords(call.seconds)}` : 'Voice call';
    case 'failed': return "Voice call, couldn't connect";
    case 'declined': return isMine ? 'Voice call, declined' : 'You declined a voice call';
    case 'busy': return isMine ? 'Voice call, they were on another call' : 'Missed voice call';
    case 'cancelled': return isMine ? 'Voice call, cancelled' : 'Missed voice call';
    default: return isMine ? 'Voice call, no answer' : 'Missed voice call';
  }
}

/** A call's line in the chat. "Call back" calls them, where the two may still call each other; the rest of it does nothing, so a
 * stray click rings nobody. */
export default function CallLine({ view: { metadata, isMine } }: { view: ChatMessageView }) {
  const call = metadata as CallMetadata;
  const over = call.state === 'ended';
  const person = useCallable(over ? (isMine ? call.callee_id : call.caller_id) : null);
  const missed = over && !isMine && !['answered', 'declined', 'failed'].includes(call.outcome ?? '');
  const Icon = missed ? PhoneMissed : !over ? PhoneCall : ['declined', 'failed'].includes(call.outcome ?? '') ? PhoneOff : isMine ? PhoneOutgoing : PhoneIncoming;
  return (
    <div data-testid="chat-call-line"
      className={`flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface py-2.5 pl-3 pr-4 text-left shadow-sm ${isMine ? 'rounded-br-md' : 'rounded-bl-md'}`}>
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${missed ? 'bg-app-error-bg text-app-error' : 'bg-app-surface-sunken text-app-text-secondary'}`}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${missed ? 'text-app-error' : 'text-app-text'}`}>{callWords(call, isMine)}</span>
        {person && (
          <button type="button" onClick={() => void callPerson(person)} data-testid="chat-call-back" aria-label={`${isMine ? 'Call again' : 'Call back'}: ${person.name}`}
            className="-mb-1 block py-1 text-xs font-semibold text-primary-600 hover:underline">
            {isMine ? 'Call again' : 'Call back'}
          </button>
        )}
      </span>
    </div>
  );
}
