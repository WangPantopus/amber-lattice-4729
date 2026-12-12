'use client';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import ChatRoomView from '@/components/chat/ChatRoomView';

export default function BusinessChatRoomPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const businessId = String(params.id || '');
  const roomId = String(params.roomId || '');
  // "Send Quote" from Customers (Wave F) opens the quote form here once; the address then drops it, so a reload or a
  // way back doesn't open it again.
  const [openQuote] = useState(() => searchParams.get('compose') === 'quote');
  useEffect(() => {
    if (!openQuote) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('compose');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [openQuote]);

  if (!businessId || !roomId) return null;

  return (
    <ChatRoomView
      roomId={roomId}
      asBusinessUserId={businessId}
      returnTo={`/app/businesses/${businessId}/chat`}
      openQuote={openQuote}
    />
  );
}
