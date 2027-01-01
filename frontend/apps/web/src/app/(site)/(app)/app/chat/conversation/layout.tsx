'use client';

/**
 * Constrains the conversation view to the viewport so the message list scrolls inside
 * the page instead of the document (fixes mouse wheel scrolling in the chat window).
 * It fills what the browser shows: on a phone, also one on its side, 100vh runs under the browser's own bars and takes
 * the message box with it. On a computer the two are the same.
 */
export default function ConversationLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col overflow-hidden flex-1 min-h-0 h-[calc(100dvh-3.5rem)]">
      {children}
    </div>
  );
}
