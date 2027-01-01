import { Check } from 'lucide-react';

/** The server's mark on a review by someone who paid the business through Pantopus (design P2). */
export default function PaidCustomerPill() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-app-success-bg px-2.5 py-0.5 text-xs font-semibold text-app-success" data-testid="paid-customer">
      <Check className="h-3 w-3" strokeWidth={3} aria-hidden /> Paid customer
    </span>
  );
}
