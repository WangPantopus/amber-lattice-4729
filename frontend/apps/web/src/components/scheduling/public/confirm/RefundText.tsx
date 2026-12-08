import { ShieldCheck } from "lucide-react";
import type { PublicEventType } from "@pantopus/types";

/** What cancelling gives back, as the server words it, for someone about to pay. */
export default function RefundText({ eventType }: { eventType: Pick<PublicEventType, "refund_text"> }) {
  if (!eventType.refund_text) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs leading-4 text-app-text-secondary" data-testid="refund-text">
      <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-app-text-muted" aria-hidden />
      {eventType.refund_text}
    </p>
  );
}
