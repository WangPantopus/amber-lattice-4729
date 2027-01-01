//
//  PrivateMatches.swift
//  Pantopus
//
//  A private match among a search's results (`docs/product/deal-agent/08-private-matches-contract.md`, section 3): the label, its photo,
//  and what its own page starts an offer with. That is handed over in memory for a moment, never in a link, and kept nowhere.
//

import SwiftUI

/// "Private match": small, beside what it is about.
struct PrivateLabel: View {
    let words: String?

    var body: some View {
        if let words {
            HStack(spacing: Spacing.s1) {
                Icon(.lock, size: 11, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
                Text(words)
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("private.label")
        }
    }
}

extension DispatchDTO {
    /// Something for sale or for free that only people it fits can see (`deal_private`).
    @MainActor var isPrivateMatch: Bool {
        DealPrivateFlags.shared.isOn && goods?.item != nil && goods?.item?.side != "want"
            && ["item_sale", "item_free"].contains(routeMode ?? "")
    }
}

/// The picture of a private thing in a row.
struct PrivateThumbnail: View {
    let photo: PrivatePhoto?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if let url = photo.flatMap({ URL(string: $0.url) }), !typeSize.isAccessibilitySize {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Theme.Color.appSurfaceSunken
            }
            .frame(width: 64, height: 64)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityHidden(true)
        }
    }
}

/// What the offer form on a private thing's page starts with, from the search that found it.
@MainActor
enum PrivateOfferHandover {
    private struct Kept {
        let id: String
        let offer: PrivateOfferStart
        let at = Date()
    }

    private static var kept: Kept?

    static func keep(_ offer: PrivateOfferStart?, for id: String) {
        kept = offer.map { Kept(id: id, offer: $0) }
    }

    /// Once, and only for the page that opens now.
    static func take(for id: String) -> PrivateOfferStart? {
        defer { kept = nil }
        guard let kept, kept.id == id, Date().timeIntervalSince(kept.at) < 15 else { return nil }
        return kept.offer
    }
}
