'use client';

import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useSocket } from '@/contexts/SocketContext';
import CallPanel from './CallPanel';
import { current, listen, subscribe } from './callStore';

let drawn = false;

/**
 * The panel has a React root of its own beside the page's: the app's shell is mounted again between some pages and is
 * missing on others, and someone on a call needs the hang-up button on all of them.
 */
function drawPanel() {
  if (drawn || !current()) return;
  drawn = true;
  const place = document.createElement('div');
  place.id = 'call-panel-root';
  document.body.append(place);
  createRoot(place).render(<CallPanel />);
}

/** Listens for calls while the app is open. Loaded after the page (AppShell). */
export default function CallLayer() {
  const socket = useSocket();
  useEffect(() => (socket ? listen(socket) : undefined), [socket]);
  useEffect(() => {
    drawPanel();
    return subscribe(drawPanel);
  }, []);
  return null;
}
