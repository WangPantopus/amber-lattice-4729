import { businessTabHref } from '@/components/business/workspaceTabs';

/**
 * "Send a payment link" from a booking whose customer has no account to bill: Money's form opens as a payment link for
 * what is left, and closing it goes back to the booking. The address carries only the booking's id; the customer's name
 * and email, and the amount, are read from the booking.
 */
export const LINK_FOR_BOOKING = 'link_for';

export const payLinkForBookingHref = (businessId: string, bookingId: string) =>
  `${businessTabHref(businessId, 'money')}&${new URLSearchParams({ section: 'invoices', [LINK_FOR_BOOKING]: bookingId })}`;

export const bookingHref = (businessId: string, bookingId: string) =>
  `/app/scheduling/bookings/${encodeURIComponent(bookingId)}?${new URLSearchParams({ ot: 'business', oid: businessId })}`;
