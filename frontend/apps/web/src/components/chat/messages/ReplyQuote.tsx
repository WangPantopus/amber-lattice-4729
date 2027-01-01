import Link from 'next/link';
import type { ChatReplyQuote } from './types';

/** The message a reply answers, above its words. `onPrimary`: inside the sender's own blue bubble. */
export default function ReplyQuote({ reply, onPrimary = false }: { reply?: ChatReplyQuote; onPrimary?: boolean }) {
  if (!reply) return null;
  return (
    <div className={`border-l-[3px] rounded px-2 py-1 mb-1.5 text-xs ${
      onPrimary ? 'border-white/50 bg-white/15' : 'border-primary-500 bg-primary-500/[0.08]'
    }`}>
      <div className={`font-semibold ${onPrimary ? 'text-white/90' : 'text-primary-600'}`}>{reply.senderName}</div>
      <div className={`line-clamp-2 ${onPrimary ? 'text-white/70' : 'text-app-muted'}`}>{reply.text}</div>
      {reply.href && <Link href={reply.href} prefetch={false} className="underline">Open original message</Link>}
    </div>
  );
}
