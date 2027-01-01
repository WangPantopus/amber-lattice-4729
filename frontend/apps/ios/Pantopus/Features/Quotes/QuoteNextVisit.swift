//
//  QuoteNextVisit.swift
//  Pantopus
//
//  Under a finished job whose quote offered repeat visits: the customer asks
//  for the next one, and the business starts its quote from the same terms.
//  Neither books, charges or agrees to anything.
//

import SwiftUI

/// The repeat visits a quote's note offers, read back after the job is done. It is what the business offered then, never
/// an agreement: another visit takes a new quote, which the customer accepts like any other.
public struct QuoteRepeatOffer: Sendable, Hashable {
    static let thisVisit = "The quoted total covers this visit only."

    let cadence: String
    /// "$140.00", tax included; nil when the price was left for a separate quote.
    let price: String?

    /// Nil for a note with no repeat visits in it, or with those words changed by hand.
    init?(note: String?) {
        let lines = (note ?? "").components(separatedBy: "\n\n")[0].components(separatedBy: "\n")
        guard [QuoteVisitTerms.firstVisit, Self.thisVisit].contains(lines[0]) else { return nil }
        let end = ". Each visit needs separate approval and an available time."
        for cadence in QuoteVisitTerms.Cadence.allCases where cadence != .once {
            let start = "Optional repeats — \(cadence.rawValue), "
            guard let line = lines.first(where: { $0.hasPrefix(start) && $0.hasSuffix(end) }) else { continue }
            let price = String(line.dropFirst(start.count).dropLast(end.count))
            if price == "price pending a separate quote" {
                self.init(cadence: cadence.rawValue, price: nil)
                return
            }
            guard price.range(of: #"^\$[\d,.]+ total per visit$"#, options: .regularExpression) != nil else { return nil }
            self.init(cadence: cadence.rawValue, price: price.replacingOccurrences(of: " total per visit", with: ""))
            return
        }
        return nil
    }

    private init(cadence: String, price: String?) {
        self.cadence = cadence
        self.price = price
    }

    /// "Every two weeks, $140.00 total per visit".
    var words: String {
        "\(cadence), \(price.map { "\($0) total per visit" } ?? "price to be quoted")"
    }

    func question(about title: String) -> String {
        "Hi! I’d like another visit for \(title). Your earlier quote offered repeat visits: \(words.lowercased()). "
            + "Could you send me a new quote with a time?"
    }

    /// The same terms for the next visit's own quote, without what was only for the first.
    static func nextNote(_ note: String) -> String {
        let parts = note.components(separatedBy: "\n\n")
        let kept = parts[0].components(separatedBy: "\n")
            .dropFirst()
            .filter { !$0.hasPrefix("First visit only — ") && $0 != "Time to be agreed." }
        return ([([thisVisit] + kept).joined(separator: "\n")] + parts.dropFirst()).joined(separator: "\n\n")
    }
}

extension QuoteSendViewModel {
    /// A new quote for the next visit, filled in from what a finished quote offered. Everything in it can be changed.
    func startNextVisit(after title: String, offer: QuoteRepeatOffer, note sent: String) {
        lines = [QuoteDraftLine(what: title, price: offer.price.map { String($0.dropFirst()) } ?? "")]
        note = QuoteRepeatOffer.nextNote(sent)
        add(.note)
        let price = offer.price.map { "\($0) total per visit, tax included" } ?? "price to be quoted"
        offered = "Your earlier quote offered: \(offer.cadence), \(price). Check the price, tax and terms before you send."
    }
}

struct QuoteNextVisit: View {
    let card: BusinessQuoteCardDTO
    let offer: QuoteRepeatOffer
    /// The customer's message can go out now, or this person may send the business's quotes.
    let isOffered: Bool
    let onAction: @MainActor (BusinessQuoteAction) -> Void
    let note: String

    @State private var isAsking = false

    private var business: String {
        card.business?.displayName ?? "the business"
    }

    private var question: String {
        offer.question(about: card.title)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Another visit")
                .scaledFont(12.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Text("Offered with this quote: \(offer.words). \(promise)")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if isOffered {
                GhostButton(title: card.isCustomer ? "Ask for another visit" : "Quote another visit") {
                    if card.isCustomer { isAsking = true } else { onAction(.quoteNextVisit(offer, note: note)) }
                }
                .accessibilityIdentifier(card.isCustomer ? "quoteDetail.askNextVisit" : "quoteDetail.quoteNextVisit")
            }
        }
        .alert("Ask for another visit?", isPresented: $isAsking) {
            Button("Send message") { onAction(.askNextVisit(question)) }
            Button("Not yet", role: .cancel) {}
        } message: {
            Text("\(business) gets this message: “\(question)” Nothing is booked or charged.")
        }
    }

    private var promise: String {
        card.isCustomer
            ? "The price and time aren’t agreed until \(business) sends a new quote and you accept it."
            : "The price and time aren’t agreed until you send a new quote and they accept it."
    }
}
