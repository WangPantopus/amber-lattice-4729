import type { ComponentType } from 'react';
import CallButton from '@/components/calls/CallButton';
import PersonMoney from './PersonMoney';

/** The conversation a header button acts on: one between two people, each as themselves. */
export interface ChatHeaderActionProps {
  otherUserId: string;
  otherName: string;
  /** Something was sent from the button: the conversation reads its messages again. */
  onDone: () => void;
  /** "Pay" or "Request" picked on Pay & Wallet: that sheet opens once. */
  openMoney?: 'pay' | 'request' | null;
}

/** The buttons in a one-to-one conversation's header, in order. A new one is one entry here. */
const HEADER_ACTIONS: { key: string; Component: ComponentType<ChatHeaderActionProps> }[] = [
  // Pay a person (money loop): the server says whether this pair may.
  { key: 'money', Component: ({ openMoney, ...conversation }) => <PersonMoney {...conversation} openWith={openMoney} /> },
  // A voice call: the server says whether this pair may.
  { key: 'call', Component: ({ otherUserId }) => <CallButton otherUserId={otherUserId} /> },
];

export default function ChatHeaderActions(props: ChatHeaderActionProps) {
  return <>{HEADER_ACTIONS.map(({ key, Component }) => <Component key={key} {...props} />)}</>;
}
