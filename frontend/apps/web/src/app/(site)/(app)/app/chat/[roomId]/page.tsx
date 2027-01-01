'use client';

import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import ChatRoomView from '@/components/chat/ChatRoomView';
import { safeRedirectPath } from '@/lib/auth-utils';

export default function ChatRoomPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const roomId = String(params.roomId || '');
  const asBusinessUserId = searchParams.get('asBusinessUserId') || undefined;
  // Back goes here, and anyone can put anything in a link: only our own pages
  // (a `javascript:` value would run in this page, `//host` would leave the site).
  const returnTo = safeRedirectPath(searchParams.get('returnTo'), '/app/chat');
  const messageId = searchParams.get('message') || undefined;
  // `?start=`, as in a chat with one person: words for an empty composer, unsent ("About order P-105: "). Read once, then
  // taken out of the address so a reload doesn't put them back.
  const [startText] = useState(() => (searchParams.get('start') || '').replace(/\s+/g, ' ').trimStart().slice(0, 500) || undefined);

  useEffect(() => {
    if (!roomId) router.replace('/app/chat');
  }, [roomId, router]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('start')) return;
    params.delete('start');
    const query = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);

  if (!roomId) return <div className="p-6 text-app-text-secondary">Redirecting...</div>;

  return (
    <ChatRoomView
      roomId={roomId}
      asBusinessUserId={asBusinessUserId}
      returnTo={returnTo}
      initialMessageId={messageId}
      initialText={startText}
      key={messageId || 'latest'}
    />
  );
}
