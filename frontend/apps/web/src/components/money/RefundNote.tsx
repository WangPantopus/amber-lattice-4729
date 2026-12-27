/** Where two or three words fit, instead of "Refunded": the person hasn't got it, and the note says what happens now. */
export const REFUND_CAME_BACK = 'Refund came back';

/** What became of a refund that this person's bank sent back, in the server's words, under the amount it is about. Nothing for everybody else. */
export default function RefundNote({ note, className = 'mt-1 text-sm', plain = false }: { note: string | null | undefined; className?: string; /** Under a headline that says it already. */ plain?: boolean }) {
  return note ? <p className={`${plain ? '' : 'font-semibold '}text-app-text ${className}`} data-testid="refund-note">{note}</p> : null;
}
