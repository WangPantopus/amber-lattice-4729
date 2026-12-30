//
//  BusinessSendViewModel+Quote.swift
//  Pantopus
//
//  The money, said before it moves (money loop, step 2): the send sheet asks
//  the server what the customer pays, what Pantopus keeps and why, the card
//  fee, what the business gets and when it is paid out, as the draft changes
//  (`POST /api/businesses/:businessId/invoices/quote`). Never computed here.
//

import Foundation

public extension BusinessSendViewModel {
    /// Changes whenever something the quote depends on changes.
    var quoteInput: String {
        let lines = lineItems.map { "\($0.amount)|\($0.quantity)" }.joined(separator: ";")
        return "\(bookingId ?? "")#\(tab.rawValue)#\(recipient?.id ?? "")#\(lines)#\(offersTipsAndTax ? taxText : "")"
    }

    /// Asks the server again about 300 ms after the last change. An unreadable
    /// or empty amount clears the quote (the form says what is wrong on Send).
    func scheduleQuote() {
        quoteTask?.cancel()
        if bookingId != nil { quote = nil }
        guard canManage, case let .success(items) = parsedLineItems(allowingBlankDescriptions: true),
              case let .success(tax) = parsedTax()
        else {
            quote = nil
            quoteError = nil
            return
        }
        let body = BusinessInvoiceQuoteRequest(
            recipientUserId: tab == .named ? recipient?.id : nil,
            lineItems: items,
            taxCents: tax,
            payLink: tab != .named,
            bookingId: bookingId
        )
        quoteTask = Task { [weak self, api, businessId] in
            do {
                try await Task.sleep(nanoseconds: 300_000_000)
                let answer: MoneySendQuoteResponse = try await api.request(
                    MoneyEndpoints.businessInvoiceQuote(businessId: businessId, body: body)
                )
                guard !Task.isCancelled, let self else { return }
                quote = answer.quote
                quoteError = nil
                // Older servers could quote a generic link for a booking. Drop
                // that response on the main actor before the sheet renders.
                if body.bookingId != bookingId || answer.quote.bookingId != bookingId {
                    quote = nil
                    quoteError = "Couldn’t confirm the booking balance. Reload the booking."
                }
            } catch {
                guard !Task.isCancelled, let self else { return }
                // Keep the last quote's place empty rather than show figures for another draft.
                quote = nil
                quoteError = MoneyErrorBody.message(for: error, fallback: "Couldn't work out the fees. Try again.")
            }
        }
    }
}
