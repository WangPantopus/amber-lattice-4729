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
    /// Tips and a tax line follow the business's tips switch.
    var offersTipsAndTax: Bool {
        access?.switches.invoiceTips == true
    }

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
                guard !Task.isCancelled, let self, currentAccount else { return }
                quote = answer.quote
                quoteError = nil
                // Older servers could quote a generic link for a booking. Drop
                // that response on the main actor before the sheet renders.
                if body.bookingId != bookingId || answer.quote.bookingId != bookingId {
                    quote = nil
                    quoteError = "Couldn’t confirm the booking balance. Reload the booking."
                }
            } catch {
                guard !Task.isCancelled, let self, currentAccount else { return }
                guard !accessDenied(error) else { return }
                // Keep the last quote's place empty rather than show figures for another draft.
                quote = nil
                quoteError = MoneyErrorBody.message(for: error, fallback: "Couldn't work out the fees. Try again.")
            }
        }
    }
}

extension BusinessSendViewModel {
    // MARK: - Parsing the draft

    /// The typed lines as integer cents, or an error sentence.
    /// The quote reads the amounts before a description is typed.
    func parsedLineItems(allowingBlankDescriptions: Bool = false) -> Result<[CreateBusinessInvoiceLineItem], DraftError> {
        var parsed: [CreateBusinessInvoiceLineItem] = []
        for (index, item) in lineItems.enumerated() {
            var description = item.description.trimmingCharacters(in: .whitespacesAndNewlines)
            if allowingBlankDescriptions, description.isEmpty { description = "Line \(index + 1)" }
            let amount = item.amount.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !description.isEmpty, !amount.isEmpty else {
                return .failure(DraftError("Complete the description and amount for line \(index + 1), or remove it."))
            }
            guard let cents = BusinessMoneyFormat.cents(fromDollars: amount) else {
                return .failure(DraftError("Enter the amount for line \(index + 1) like 125.50, with at most two decimals."))
            }
            guard let quantity = Int(item.quantity.trimmingCharacters(in: .whitespacesAndNewlines)),
                  (1...10000).contains(quantity)
            else {
                return .failure(DraftError("Quantity for line \(index + 1) must be a whole number from 1 to 10,000."))
            }
            parsed.append(CreateBusinessInvoiceLineItem(description: description, amountCents: cents, quantity: quantity))
        }
        return parsed.isEmpty ? .failure(DraftError("At least one line item is required")) : .success(parsed)
    }

    /// The tax line in cents; nil when blank. Fails on an unreadable amount.
    func parsedTax() -> Result<Int?, DraftError> {
        guard offersTipsAndTax else { return .success(nil) }
        let text = taxText.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return .success(nil) }
        if text.range(of: #"^\$?0+([.,]0{0,2})?$"#, options: .regularExpression) != nil { return .success(nil) }
        guard let cents = BusinessMoneyFormat.cents(fromDollars: text) else {
            return .failure(DraftError("Enter the sales tax as an amount like 4.30, or leave it empty."))
        }
        return .success(cents)
    }
}

struct DraftError: Error {
    let message: String

    init(_ message: String) {
        self.message = message
    }
}

extension CreateBusinessInvoiceRequest {
    /// The same draft with its request id.
    func with(clientRequestId: String) -> CreateBusinessInvoiceRequest {
        CreateBusinessInvoiceRequest(
            recipientUserId: recipientUserId,
            gigId: gigId,
            lineItems: lineItems,
            dueDate: dueDate,
            memo: memo,
            clientRequestId: clientRequestId,
            tipsOn: tipsOn,
            taxCents: taxCents
        )
    }
}
