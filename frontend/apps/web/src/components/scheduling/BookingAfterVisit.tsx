"use client";

// After a business's visit, for whoever booked it: what they paid as PDFs, and "How was it?" while the server says it
// can be reviewed. Nothing when there is neither.

import type { BookingMoney } from "@pantopus/types";
import PdfButton from "@/components/money/PdfButton";
import HowWasIt from "@/components/reviews/HowWasIt";

/** The receipts of a booking: what was paid to book it, and its bill after the visit. */
function papersOf(bookingId: string, paidToBook: boolean, money?: BookingMoney | null) {
  if (!money) return [];
  const bill = money.balance_state === "paid" ? money.balance_invoice_id : null;
  return [
    ...(paidToBook && money.paid_cents > 0 ? [{ label: bill ? "Deposit receipt" : "Receipt", path: `/api/me/transactions/booking/${bookingId}/receipt.pdf` }] : []),
    ...(bill ? [{ label: paidToBook ? "Final bill receipt" : "Receipt", path: `/api/invoices/${bill}/receipt.pdf` }] : []),
  ];
}

export default function BookingAfterVisit({ bookingId, businessId, businessName, money, paidToBook, past, className = "" }: {
  bookingId: string;
  businessId: string;
  businessName?: string | null;
  money?: BookingMoney | null;
  /** Its own payment went through (as against a bill sent later). */
  paidToBook: boolean;
  /** The visit is over: it may be reviewed. */
  past: boolean;
  className?: string;
}) {
  const papers = papersOf(bookingId, paidToBook, money);
  return (
    <>
      {papers.length > 0 && (
        <div className={`flex flex-wrap gap-x-4 gap-y-1 ${className}`}>
          {papers.map((paper) => (
            <PdfButton key={paper.path} path={paper.path} name={`${businessName || "Booking"} ${paper.label}.pdf`}>{paper.label} (PDF)</PdfButton>
          ))}
        </div>
      )}
      {past && <HowWasIt businessId={businessId} bookingId={bookingId} className={className} />}
    </>
  );
}
