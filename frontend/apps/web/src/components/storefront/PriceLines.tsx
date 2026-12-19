import type { BuyerOrder, OrderPreview } from '@pantopus/api/endpoints/storefrontOrders';

type Priced = Pick<OrderPreview | BuyerOrder,
  'subtotal_text' | 'discount_cents' | 'discount_text' | 'tax_cents' | 'tax_text' | 'tip_cents' | 'tip_text' | 'total_text'>;

/** The order's money, line by line, in the server's words. Nothing is added up here. */
export default function PriceLines({ priced, couponLabel, feeLine = false, refundedText, className = '' }: {
  priced: Priced;
  couponLabel?: string | null;
  /** "Pantopus fee $0.00", while the order is being made. */
  feeLine?: boolean;
  refundedText?: string | null;
  className?: string;
}) {
  const row = (label: string, text: string, tone = 'text-app-text') => (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <dt className="min-w-0 break-words text-app-text-secondary">{label}</dt>
      <dd className={`shrink-0 tabular-nums ${tone}`}>{text}</dd>
    </div>
  );
  return (
    <dl className={className} data-testid="price-lines">
      {row('Subtotal', priced.subtotal_text)}
      {priced.discount_cents > 0 && row(couponLabel ? `Coupon (${couponLabel})` : 'Coupon', priced.discount_text.replace(/^-/, '−'), 'text-green-700')}
      {priced.tax_cents > 0 && row('Tax', priced.tax_text)}
      {priced.tip_cents > 0 && row('Tip', priced.tip_text)}
      {feeLine && row('Pantopus fee', '$0.00', 'text-green-700')}
      <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-app-border pt-2.5 text-base font-bold text-app-text">
        <dt>Total</dt>
        <dd className="tabular-nums">{priced.total_text}</dd>
      </div>
      {refundedText && row('Refunded', refundedText, 'text-app-text')}
    </dl>
  );
}
