//
//  CrewDayPriced.swift
//  Pantopus
//
//  A price as the server worked it out. On most days the tax is inside it. On a `tax_added` day the crew typed a price before
//  tax, and each home's tax comes from its own address: then the three amounts stand apart, and the app adds up none of them.
//

import SwiftUI

protocol CrewDayPriced {
    /// Nil while it isn't known: never shown as $0.
    var knownTotalCents: Int? { get }
    var knownTaxCents: Int? { get }
    var beforeTaxCents: Int? { get }
    /// `tax_added`, or `tax_inside`; missing from an older server, and then it is inside.
    var priceConvention: String? { get }
}

extension CrewDayPriced {
    var totalCents: Int {
        knownTotalCents ?? 0
    }

    var taxCents: Int {
        knownTaxCents ?? 0
    }

    var addsTax: Bool {
        priceConvention == "tax_added"
    }

    /// Every part of it is there. A tax of 0 was looked up; a missing one wasn't.
    var isExact: Bool {
        !addsTax || beforeTaxCents != nil && knownTaxCents != nil && totalCents > 0
    }
}

/// The price a crew typed before tax, with the day's estimated rate: never said as the price itself.
enum CrewDayEstimate {
    static let under = "Sales tax depends on your address. You see your exact total before you reserve."

    /// "About $217.60 with tax", or the lowest of several.
    static func text(_ cents: Int, isLowest: Bool = false) -> String {
        "\(isLowest ? "From about" : "About") \(CrewDayMoney.text(cents)) with tax"
    }

    /// An extra beside the work: "$20 more", or "About $21.76 more with tax".
    static func more(_ cents: Int, addsTax: Bool) -> String {
        addsTax ? "About \(CrewDayMoney.text(cents)) more with tax" : "\(CrewDayMoney.text(cents)) more"
    }
}

extension CrewDayOptionDTO {
    /// The estimate in words, under the name: too long to stand beside it. Nil where the tax is inside the price.
    func estimate(_ words: (Int) -> String) -> String? {
        addsTax ? priceCents.map(words) : nil
    }
}

/// The estimate as the price of a page. It is a sentence, so it goes on in a second line where it has to.
struct CrewDayEstimateText: View {
    let cents: Int
    var isLowest = false
    var size: CGFloat = 20

    var body: some View {
        Text(CrewDayEstimate.text(cents, isLowest: isLowest))
            .scaledFont(size, weight: .bold)
            .monospacedDigit()
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// No exact total, so nothing can be agreed to yet.
struct CrewDayTotalUnknown: View {
    var body: some View {
        CrewDayStateCard(
            tone: "warn",
            title: "We can't confirm your total yet",
            words: "We don't know the sales tax for this visit yet, so you can't reserve it now. Nothing was charged."
        ) { EmptyView() }
            .accessibilityIdentifier("crewDay.total.unknown")
    }
}
