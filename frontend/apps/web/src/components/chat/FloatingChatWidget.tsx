'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { useBadges } from '@/contexts/BadgeContext';
import { isDealRoom } from '@/components/deals/paths';
import { isBusinessChat } from '@/components/UnifiedFAB';
import { useFloatingChatHidden } from './floatingChatHidden';

// Every app page shows the closed bubble. Load the inbox and conversation
// controls only when someone opens them, including on phones where the panel
// is hidden. Keep the panel's dimensions while its code downloads.
const panelLoading = () => <div role="status" className="p-4 text-sm text-app-muted">Loading messages…</div>;
const MiniConversationList = dynamic(() => import('./MiniConversationList'), { loading: panelLoading });
const MiniChatView = dynamic(() => import('./MiniChatView'), { loading: panelLoading });

type WidgetView = 'closed' | 'list' | 'chat';

interface ActiveChat {
  roomId?: string;
  otherUserId?: string;
  name: string;
  avatar?: string;
}

export default function FloatingChatWidget() {
  const pathname = usePathname();
  const router = useRouter();
  const { unreadMessages } = useBadges();

  const [view, setView] = useState<WidgetView>('closed');
  const [activeChat, setActiveChat] = useState<ActiveChat | null>(null);
  // A screen that keeps it off while open (the Christmas card send flow).
  const keptOff = useFloatingChatHidden();

  // Keep Home recovery and decision-history text unobstructed, and the answers to a bid or an offer. Messages remain in
  // the app header while this focused flow is open.
  if (keptOff || pathname?.startsWith('/app/chat') || isBusinessChat(pathname ?? '') || isDealRoom(pathname ?? '') || pathname === '/app/homes/member-removals'
    || /^\/app\/homes\/[^/]+\/owners\/review-claim\/history\/?$/.test(pathname ?? '')) return null;

  const handleSelectConversation = (chat: ActiveChat) => {
    setActiveChat(chat);
    setView('chat');
  };

  const handleBack = () => {
    setActiveChat(null);
    setView('list');
  };

  const handleExpand = () => {
    if (activeChat?.otherUserId) {
      router.push(`/app/chat/conversation/${activeChat.otherUserId}`);
    } else if (activeChat?.roomId) {
      router.push(`/app/chat/${activeChat.roomId}`);
    } else {
      router.push('/app/chat');
    }
    setView('closed');
    setActiveChat(null);
  };

  const handleClose = () => {
    setView('closed');
    setActiveChat(null);
  };

  // Closed: show chat bubble. Tablet and desktop only (md:flex): on a phone the
  // 360 px panel ran off the screen and the bubble covered the page, while the
  // header's Messages icon and the Mail tab already open chat with its badge.
  if (view === 'closed') {
    return (
      <button
        type="button"
        aria-label="Open messages panel"
        onClick={() => setView('list')}
        className="fixed bottom-[calc(6rem+var(--fab-lift,0px))] right-6 z-40 w-14 h-14 rounded-full bg-primary-600 text-white shadow-lg hover:bg-primary-700 hover:shadow-xl transition-all duration-200 hidden md:flex items-center justify-center"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
        </svg>
        {unreadMessages > 0 && (
          <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
            {unreadMessages > 9 ? '9+' : unreadMessages}
          </span>
        )}
      </button>
    );
  }

  // Panel (list or chat view). In a short window, or on a phone on its side, it
  // takes what is left under the top bar, which would otherwise cover its buttons.
  return (
    <div
      className="fixed bottom-[calc(6rem+var(--fab-lift,0px))] right-6 z-40 w-[360px] h-[500px] max-h-[calc(100dvh-10rem)] bg-surface rounded-2xl shadow-2xl border border-app hidden md:flex flex-col overflow-hidden transition-all duration-200 ease-in-out"
      onWheel={(e) => e.stopPropagation()}
    >
      {view === 'list' ? (
        <>
          {/* List header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-app">
            <h3 className="font-semibold text-app text-sm">Messages</h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => { router.push('/app/chat'); handleClose(); }}
                className="w-7 h-7 rounded-full hover:bg-surface-muted flex items-center justify-center text-app-muted transition-colors"
                title="Open full chat"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="w-7 h-7 rounded-full hover:bg-surface-muted flex items-center justify-center text-app-muted transition-colors"
                aria-label="Close chat"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
          <MiniConversationList onSelectConversation={handleSelectConversation} />
        </>
      ) : (
        <MiniChatView
          roomId={activeChat?.roomId}
          otherUserId={activeChat?.otherUserId}
          name={activeChat?.name || 'Chat'}
          avatar={activeChat?.avatar}
          onBack={handleBack}
          onExpand={handleExpand}
          onClose={handleClose}
        />
      )}
    </div>
  );
}
