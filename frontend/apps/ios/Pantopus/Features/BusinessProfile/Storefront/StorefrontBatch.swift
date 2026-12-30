//
//  StorefrontBatch.swift
//  Pantopus
//
//  An item offered as one batch: when it is picked up and until when it can be ordered, on its row and in its sheet; and its
//  sheet once it can't be had any more, always under its name.
//

import SwiftUI

/// "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM" and "Order until Fri, Jan 1, 12:00 PM", as the server says them.
@MainActor
struct StorefrontBatchWords: View {
    let batch: ItemBatchDTO
    var size: CGFloat = 12

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(batch.pickupWords)
                .scaledFont(size, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(batch.orderWords)
                .scaledFont(size)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

/// What the link of a batch opens once it is sold out, too late, or stopped by its shop.
@MainActor
struct StorefrontItemGoneSheet: View {
    let item: StorefrontItem
    let why: StorefrontItem.WhyNot
    let shop: StorefrontShop?
    @Environment(\.dismiss) private var dismiss
    /// The iPad card's height at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 330

    private var name: String {
        shop?.name ?? "this business"
    }

    private var happened: String {
        switch why {
        case .soldOut: "Sold out"
        case .closed: item.batch?.closedWords ?? why.words
        case .off: "\(name) isn't offering this right now"
        }
    }

    private var hasMore: Bool {
        shop?.storefront.items.contains { $0.id != item.id && $0.canOrder && $0.whyNot == nil } ?? false
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    StorefrontItemPicture(url: item.imageURL, size: 84)
                        .opacity(0.5)
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        // What happened first. A next step for what can't be had goes below it, above the way to the rest of the shop.
                        Text(happened)
                            .scaledFont(17, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityIdentifier("storefront.itemGone.why")
                        Text(item.service.priceLabel)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        if let batch = item.batch, why != .off {
                            Text("It was for \(batch.pickupWords.replacingOccurrences(of: "Pickup", with: "pickup", options: .anchored)).")
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Text("Keep the link: when \(name) offers it again, it opens here.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s0)
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(item.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                        .accessibilityIdentifier("storefront.itemGone.close")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if hasMore {
                    PantopusButton(title: "See what else \(name) has", kind: .business) { dismiss() }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.vertical, Spacing.s3)
                        .frame(maxWidth: 640)
                        .frame(maxWidth: .infinity)
                        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                        .accessibilityIdentifier("storefront.itemGone.more")
                }
            }
        }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .accessibilityIdentifier("storefront.itemGone")
        .closesOnEscape { dismiss() }
    }
}
