'use client';

import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import type { businessMoney } from '@pantopus/api';
import QuoteLines from './QuoteLines';

/** C2, the green paid screen a customer shows the staff: what was paid, by whom, when, and the receipt. */
export default function PaidScreen({ paid }: { paid: businessMoney.PaidScreen }) {
  const refunded = paid.state === 'refunded';
  // Opens the payer's chat with the business, its first message already written with the payment's reference.
  const chat = `/app/chat/conversation/${encodeURIComponent(paid.problem.business_user_id)}?start=${encodeURIComponent(paid.problem.prefill)}`;
  return (
    <section aria-label="Payment" className={`overflow-hidden rounded-2xl border ${refunded ? 'border-app-border' : 'border-emerald-200'}`}>
      <div className={`flex flex-col items-center px-6 py-8 text-center ${refunded ? 'bg-app-surface' : 'bg-emerald-600 text-white'}`}>
        <CheckCircle2 className="h-16 w-16" aria-hidden />
        <p className="mt-3 text-3xl font-extrabold tabular-nums">{refunded ? 'Refunded' : paid.amount_text}</p>
        <p className="mt-1 text-lg font-semibold">{paid.payer}</p>
        <p className={`text-sm ${refunded ? 'text-app-text-secondary' : 'text-emerald-50'}`}>{paid.business_name} · {paid.paid_text}</p>
        {!refunded && <p className="mt-4 rounded-full bg-white/20 px-4 py-1.5 text-sm font-semibold">{paid.show_staff_text}</p>}
      </div>
      <div className="space-y-3 bg-app-surface px-5 py-4">
        <QuoteLines lines={paid.lines} />
        <p className="text-xs text-app-text-secondary">Paid with {paid.method_text} · Ref {paid.reference}</p>
        {paid.refunded_text && <p className="text-sm text-app-text">{paid.refunded_text}</p>}
        {paid.receipt && (paid.receipt.link
          ? <Link href={paid.receipt.link} className="block text-sm font-medium text-emerald-700 hover:underline">{paid.receipt.text}</Link>
          : <p className="text-sm text-app-text-secondary">{paid.receipt.text}</p>)}
        <Link href={chat} className="block text-sm text-app-text-secondary underline">{paid.problem.text}</Link>
      </div>
    </section>
  );
}
