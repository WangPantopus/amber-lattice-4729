//
//  MomentBuySheet.swift
//  Pantopus
//
//  What a Business Moment sells, bought over the Moment (Wave D): the item with its choices, then into the bag, or
//  straight to checkout. The item is read from the business's own page, so a price or a "sold out" is today's.
//

import SwiftUI

/// The item a Moment's chip named, and whose it is.
struct MomentPurchase: Identifiable, Hashable {
    let item: MomentOrderItemDTO
    let businessName: String

    var id: String {
        item.id
    }
}

@MainActor
struct MomentBuySheet: View {
    let purchase: MomentPurchase
    /// It is in the bag: the viewer says so.
    let onAdded: @MainActor () -> Void
    /// The business's own page, when the item can't be bought here.
    let onOpenPage: @MainActor () -> Void
    @State private var page: BusinessProfileViewModel
    @State private var checkout: StorefrontCheckoutTarget?
    @Environment(\.dismiss) private var dismiss

    init(purchase: MomentPurchase, onAdded: @escaping @MainActor () -> Void, onOpenPage: @escaping @MainActor () -> Void) {
        self.purchase = purchase
        self.onAdded = onAdded
        self.onOpenPage = onOpenPage
        // The Moment is what they are looking at: reading the page for its item is not a page view.
        _page = State(initialValue: BusinessProfileViewModel(
            businessId: purchase.item.businessId, source: .businessMoment, countsView: false
        ))
    }

    private var content: BusinessProfileContent? {
        if case let .loaded(content) = page.state { content } else { nil }
    }

    var body: some View {
        Group {
            if let checkout {
                StorefrontCheckoutSheet(target: checkout) { dismiss() }
            } else if let content, let item = content.storefront?.item(purchase.item.id), item.canOrder, item.whyNot == nil {
                StorefrontItemSheet(
                    item: item,
                    // The item and then the bag are one sheet here: its size is chosen once, below.
                    sizesItself: false,
                    onBuyNow: { line in
                        add(line, name: content.header.displayName)
                        checkout = StorefrontCheckoutTarget(content)
                    },
                    onAdd: { line in
                        add(line, name: content.header.displayName)
                        onAdded()
                    }
                )
            } else {
                waiting
            }
        }
        // One size for the whole sheet, the bag included: page-sized on an iPad; phones keep the full-height sheet.
        .presentationSizingPageOnIPad()
    }

    private func add(_ line: StorefrontBagLine, name: String) {
        StorefrontBags.shared.add(
            line,
            businessId: purchase.item.businessId,
            businessName: name,
            wayIn: BusinessPageSource.businessMoment.rawValue
        )
    }

    /// Still reading, or it can't be bought any more: at the top of a phone's sheet, one block in the middle of a larger
    /// one.
    private var waiting: some View {
        NavigationStack {
            VStack(spacing: Spacing.s4) {
                StorefrontItemPicture(
                    url: purchase.item.imageURL.flatMap(URL.init(string:)),
                    size: WideLayout.isBigScreen ? 160 : 96
                )
                Text([purchase.item.name, purchase.item.priceText].compactMap { $0 }.joined(separator: " \u{00B7} "))
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                if isReading {
                    ProgressView().tint(Theme.Color.business)
                } else {
                    Text(content == nil ? "Couldn't load this item. Check your connection." : "This isn't available right now.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                    GhostButton(title: "See \(purchase.businessName)") { onOpenPage() }
                        .padBottomActionWidth()
                        .accessibilityIdentifier("momentBuy.openPage")
                }
                if !WideLayout.isBigScreen { Spacer() }
            }
            .padding(Spacing.s6)
            .frame(maxWidth: .infinity)
            .centeredClearOfFold()
            .background(Theme.Color.appBg)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
        }
        .closesOnEscape("Close") { dismiss() }
        .task { await page.readPage() }
        .accessibilityIdentifier("momentBuy")
    }

    private var isReading: Bool {
        if case .loading = page.state { return true }
        return false
    }
}
