//
//  HomeTaskGigPreview.swift
//  Pantopus
//
//  The household task as helpers will see it on the Gigs feed, beside "Find help for this task" on a big screen: the
//  feed's own row from what is typed, and what stays private. A publication already sent shows as it was sent.
//

import SwiftUI

struct HomeTaskGigPreview: View {
    let model: HomeTaskGigViewModel

    var body: some View {
        HomeFormPreview(
            title: "What helpers will see",
            caption: "The card on the Gigs feed. It opens to the full description.",
            identifier: "homeTaskGigPreview"
        ) {
            GigRow(content: content)
                // A picture of the task, not a task: nothing on it opens.
                .allowsHitTesting(false)
                .accessibilityElement(children: .combine)
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Icon(.mapPin, size: 14, color: Theme.Color.appTextSecondary)
                Text(place)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private var content: GigCardContent {
        let sent = model.pending?.fields
        return GigCardContent(
            id: "homeTaskGigPreview",
            category: GigsCategory.from(backendKey: sent?.category ?? model.category),
            metaLine: "just now",
            title: Self.words(sent?.title ?? model.title) ?? "Your public title",
            body: Self.words(sent?.description ?? model.description) ?? "Your public description shows here.",
            price: price(sent),
            // A new task has no bids yet: the feed shows "Be the first".
            bidCount: 0,
            distanceLabel: nil
        )
    }

    /// The budget as the feed writes it.
    private func price(_ sent: HomeTaskGigFields?) -> String {
        let typed = model.budget.replacingOccurrences(of: Locale.current.decimalSeparator ?? ".", with: ".")
        let amount = sent.map { NSDecimalNumber(decimal: $0.price).doubleValue } ?? Double(typed)
        // A pasted figure can be far past what the feed writes as whole dollars.
        guard let amount, amount > 0, amount < 1_000_000_000 else { return "Budget" }
        return GigsFeedViewModel.priceLabel(price: amount, payType: nil)
    }

    /// The city helpers see until one of them has the task.
    private var place: String {
        let location = model.pending?.fields.location ?? model.location
        let city = [location?.city, location?.state].compactMap(Self.words).joined(separator: ", ")
        return city.isEmpty
            ? "Helpers see the city. The exact address goes only to the helper you pick."
            : "Helpers see \(city). The exact address goes only to the helper you pick."
    }

    private static func words(_ text: String?) -> String? {
        let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }
}
