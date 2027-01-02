import { Fragment } from 'react';
import type { BuyerOrder, OrderFulfillment, OrderPreview, PreviewFulfillment } from '@pantopus/api/endpoints/storefrontOrders';

type Priced = Pick<OrderPreview | BuyerOrder,
  'subtotal_text' | 'discount_cents' | 'discount_text' | 'tax_cents' | 'tax_text' | 'tip_cents' | 'tip_text' | 'total_text'> & {
  /** What bringing it costs, of a bag or of an order. `tax_known` false, in a bag: the tax isn't in the total yet. */
  fulfillment?: Pick<OrderFulfillment, 'mode' | 'label' | 'fee_text'> & { big_items?: OrderFulfillment['big_items']; tax_known?: PreviewFulfillment['tax_known'] };
};

/** A gift card's part of the total, and what is left for the buyer's card. */
export interface GiftCardPart { last4: string | null; appliedText: string; refundedText?: string | null; dueLabel: string; dueText: string }

/** The order's money, line by line, in the server's words. Nothing is added up here. */
export default function PriceLines({ priced, couponLabel, reward = false, giftCard, feeLine = false, refundedText, returned, className = '' }: {
  priced: Priced;
  couponLabel?: string | null;
  /** The discount is a loyalty reward, not a coupon. */
  reward?: boolean;
  giftCard?: GiftCardPart | null;
  /** "Pantopus fee $0.00", while the order is being made. */
  feeLine?: boolean;
  refundedText?: string | null;
  /** Once a bank sent a refund back: what became of it, in place of the one line. */
  returned?: BuyerOrder['refund'];
  className?: string;
}) {
  const row = (label: string, text: string, tone = 'text-app-text') => (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <dt className="min-w-0 break-words text-app-text-secondary">{label}</dt>
      <dd className={`shrink-0 tabular-nums ${tone}`}>{text}</dd>
    </div>
  );
  // A pickup costs nothing extra, and says nothing of it.
  const way = priced.fulfillment && priced.fulfillment.mode !== 'pickup' ? priced.fulfillment : null;
  const taxOpen = way?.tax_known === false;
  return (
    <dl className={className} data-testid="price-lines">
      {row('Subtotal', priced.subtotal_text)}
      {priced.discount_cents > 0 && row(reward ? 'Loyalty reward' : couponLabel ? `Coupon (${couponLabel})` : 'Coupon', priced.discount_text.replace(/^-/, '−'), 'text-green-700')}
      {way && row(way.label ?? (way.mode === 'shipping' ? 'Shipping' : 'Delivery'), way.fee_text)}
      {way?.big_items?.map((item, index) => <Fragment key={item.catalog_item_id ?? index}>{row(item.label ?? `Big item: ${item.name}`, item.charge_text)}</Fragment>)}
      {taxOpen ? row('Tax', 'Once we know the address') : priced.tax_cents !== null && priced.tax_cents > 0 && priced.tax_text !== null && row('Tax', priced.tax_text)}
      {priced.tip_cents > 0 && row('Tip', priced.tip_text)}
      {feeLine && row('Pantopus fee', '$0.00', 'text-green-700')}
      <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-app-border pt-2.5 text-base font-bold text-app-text">
        <dt>{taxOpen ? 'Total before tax' : 'Total'}</dt>
        <dd className="tabular-nums">{priced.total_text}</dd>
      </div>
      {giftCard && row(`Gift card${giftCard.last4 ? ` ending ${giftCard.last4}` : ''}`, `−${giftCard.appliedText.replace(/^-/, '')}`, 'text-green-700')}
      {giftCard && row(giftCard.dueLabel, giftCard.dueText, 'font-semibold text-app-text')}
      {giftCard?.refundedText && !returned && row('Back on the gift card', giftCard.refundedText)}
      {returned ? returned.lines.map((line) => <Fragment key={line.key}>{row(line.label, line.text)}</Fragment>) : refundedText ? row('Refunded', refundedText, 'text-app-text') : null}
    </dl>
  );
}
