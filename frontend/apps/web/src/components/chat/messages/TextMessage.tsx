import type { ChatMessage } from '@pantopus/types';
import { MomentQuote } from '@/components/moments/MomentLinks';
import { PostLinkContent } from '../../feed/LinkPreviewCard';
import MessageAttachments from './media/MessageAttachments';
import ItemMessage from '../items/ItemMessage';
import { useItemCard } from '../items/itemCards';
import LinkPreview, { outsideLink } from './LinkPreview';
import ReplyQuote from './ReplyQuote';
import type { ChatMessageView } from './types';

const EMOJI_ONLY_REGEX = /^(\p{Emoji_Presentation}|\p{Emoji}\uFE0F|\p{Emoji_Modifier_Base}\p{Emoji_Modifier}?){1,5}$/u;
function isEmojiOnly(text?: string): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 30) return false;
  return EMOJI_ONLY_REGEX.test(trimmed);
}

/** The Moment this message replies to: its live quote, or only its id until that is read. */
function momentOf(msg: ChatMessage) {
  const quotedId = msg.metadata?.moment?.id;
  return msg.moment ?? (typeof quotedId === 'string' && /^[a-f0-9-]{36}$/i.test(quotedId) ? { id: quotedId } : null);
}

/** Words, photos, videos and files, and what a link opens. Emoji alone are large, with no bubble. */
export default function TextMessage({ view }: { view: ChatMessageView }) {
  const { msg, isMine, text, showText, attachments, reply } = view;
  const moment = momentOf(msg);
  const pendingClass = `${msg._optimistic ? 'opacity-60' : ''} ${msg._failed ? 'opacity-70 ring-1 ring-red-400' : ''}`;
  // A Pantopus link is the thing itself: alone it is just the card, with words around it the card sits under them.
  const card = useItemCard(msg);
  const linkAlone = Boolean(card) && /^https?:\/\/\S+$/.test(text.trim());
  // With the card under them, the words don't need the address of the same thing.
  const words = card && !linkAlone ? text.replace(/\s*https?:\/\/\S+/, '').trim() || text : text;
  const outside = showText && !msg._optimistic ? outsideLink(text) : null;
  const emojiOnly = showText && isEmojiOnly(text) && attachments.length === 0;

  return (
    <>
      {moment && <MomentQuote quote={moment} own={isMine} />}
      {emojiOnly ? (
        <>
          <ReplyQuote reply={reply} />
          <div className={`text-4xl leading-snug ${pendingClass}`}>{text}</div>
        </>
      ) : linkAlone ? <><ReplyQuote reply={reply} /><ItemMessage view={view} /></> : (
        // Photos and files stand on their own, with the words sent along right under them.
        <div className={`flex flex-col gap-1 rounded-2xl ${isMine ? 'items-end' : 'items-start'} ${pendingClass}`}>
          {attachments.length > 0 && <MessageAttachments view={view} />}
          {(showText || reply || attachments.length === 0) && (
            <div
              className={`max-w-full px-3.5 py-2 rounded-2xl text-sm whitespace-pre-wrap ${
                isMine
                  ? 'bg-primary-600 text-white rounded-br-md'
                  : 'bg-surface text-app border border-app rounded-bl-md'
              }`}
            >
              <ReplyQuote reply={reply} onPrimary={isMine} />
              {showText && <span className="[&_a]:text-inherit"><PostLinkContent content={words} /></span>}
            </div>
          )}
        </div>
      )}
      {card && !linkAlone && <div className={`mt-1 flex ${isMine ? 'justify-end' : ''}`}><ItemMessage view={view} /></div>}
      {!card && outside && <LinkPreview url={outside} isMine={isMine} />}
    </>
  );
}
