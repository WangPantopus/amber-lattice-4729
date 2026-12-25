/** Beside the note, instead of "Refunded": it was sent, and the note says what became of it. */
export const REFUND_SENT = 'Refund sent';

/** What became of a refund that this person's bank sent back, in the server's words, under the amount it is about. Nothing for everybody else. */
export default function RefundNote({ note, className = 'mt-1 text-sm' }: { note: string | null | undefined; className?: string }) {
  return note ? <p className={`font-semibold text-app-text ${className}`} data-testid="refund-note">{note}</p> : null;
}
