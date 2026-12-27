import type { ChatMessageView } from './types';

/** Any other line the server wrote: centered, as in the apps, never as if the person it is filed under had typed it.
 * Some begin where a name should be ("left the chat"). */
export default function SystemLine({ view: { msg, text, isMine, who } }: { view: ChatMessageView }) {
  return (
    <p data-chat-message-id={msg.id} className="mx-auto my-2 max-w-[85%] whitespace-pre-wrap text-center text-xs text-app-text-secondary [overflow-wrap:anywhere]">
      {/^[a-z]/.test(text) ? `${isMine ? 'You' : who} ${text}` : text}
    </p>
  );
}
