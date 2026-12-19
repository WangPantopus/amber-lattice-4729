//
//  StorefrontPresenter.swift
//  Pantopus
//
//  Buying from a business's page (Wave D): an item's own sheet, the bag, and what a link or another screen asked to
//  have open when the page came up. Kept out of `BusinessProfileView`.
//

import SwiftUI

@Observable
@MainActor
final class StorefrontPresenter {
    var item: StorefrontItem?
    var checkout: StorefrontCheckoutTarget?
    /// The bag opens once the item's sheet has closed.
    @ObservationIgnored private var opensBagNext: StorefrontCheckoutTarget?

    func actions(for page: BusinessProfileContent, viewModel: BusinessProfileViewModel) -> StorefrontActions {
        StorefrontActions(
            onAdd: { self.add(StorefrontBagLine(one: $0), to: page, viewModel: viewModel) },
            onOpen: { self.item = $0 },
            canBuy: !page.viewerOnTeam
        )
    }

    func add(_ line: StorefrontBagLine, to page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        StorefrontBags.shared.add(
            line,
            businessId: page.businessId,
            businessName: page.header.displayName,
            wayIn: viewModel.storefrontWayIn
        )
    }

    /// "View bag"; nil for the business's own team, which buys nothing here.
    func bagAction(for page: BusinessProfileContent) -> (@MainActor () -> Void)? {
        guard !page.viewerOnTeam else { return nil }
        return { self.openBag(page) }
    }

    func openBag(_ page: BusinessProfileContent) {
        guard let target = StorefrontCheckoutTarget(page) else { return }
        guard item == nil else {
            opensBagNext = target
            item = nil
            return
        }
        checkout = target
    }

    func itemClosed() {
        checkout = opensBagNext ?? checkout
        opensBagNext = nil
    }

    /// What was asked for before the page was here: the bag, or one item.
    func openWanted(on page: BusinessProfileContent) {
        guard let storefront = page.storefront, !page.viewerOnTeam,
              let wanted = StorefrontOpening.take(page.businessId) else { return }
        switch wanted {
        case .bag:
            if StorefrontBags.shared.bag(page.businessId) != nil { openBag(page) }
        case let .item(id):
            if let found = storefront.item(id), found.canOrder, found.inStock { item = found }
        }
    }
}

struct StorefrontSheets: ViewModifier {
    @Bindable var presenter: StorefrontPresenter
    let viewModel: BusinessProfileViewModel

    private var page: BusinessProfileContent? {
        if case let .loaded(page) = viewModel.state { page } else { nil }
    }

    func body(content: Content) -> some View {
        content
            .sheet(item: $presenter.item, onDismiss: { presenter.itemClosed() }, content: { item in
                StorefrontItemSheet(item: item) { line in
                    if let page { presenter.add(line, to: page, viewModel: viewModel) }
                }
            })
            .sheet(item: $presenter.checkout, onDismiss: { Task { await viewModel.refresh() } }, content: {
                StorefrontCheckoutSheet(target: $0)
            })
            .task(id: page?.storefront != nil) {
                guard let page, page.storefront != nil else { return }
                // Whatever the app was showing over the last screen closes first.
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                presenter.openWanted(on: page)
            }
    }
}

private extension StorefrontBagLine {
    /// One of an item with nothing to choose.
    init(one item: StorefrontItem) {
        self.init(
            itemId: item.id,
            name: item.name,
            imageURL: item.imageURL?.absoluteString,
            priceCents: item.priceCents ?? 0,
            options: [],
            note: nil,
            quantity: 1
        )
    }
}
