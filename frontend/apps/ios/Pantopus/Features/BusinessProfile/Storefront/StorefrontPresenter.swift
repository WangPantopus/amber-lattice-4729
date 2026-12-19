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
    /// A service a search or a link named: its times open over the page.
    var booking: BusinessServiceBooking?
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

    func openBag(_ page: BusinessProfileContent, pickupAt: Date? = nil) {
        guard let target = StorefrontCheckoutTarget(page, pickupAt: pickupAt) else { return }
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

    /// What was asked for before the page was here: the bag, one item, or what a link named.
    func openWanted(on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        guard !page.viewerOnTeam,
              let wanted = StorefrontOpening.take(for: [page.businessId, page.header.handle]) else { return }
        switch wanted {
        case .bag: openBagIfAny(page)
        case let .item(id): open(itemId: id, on: page)
        case let .link(link): open(link, on: page, viewModel: viewModel)
        }
    }

    private func openBagIfAny(_ page: BusinessProfileContent) {
        if StorefrontBags.shared.bag(page.businessId) != nil { openBag(page) }
    }

    private func open(itemId: String, on page: BusinessProfileContent) {
        if let found = page.storefront?.item(itemId), found.canOrder {
            if found.inStock { item = found }
        } else {
            booking = page.services.first { $0.id == itemId }?.booking
        }
    }

    private func open(_ link: StorefrontLink, on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        let lines = page.storefront.map(link.lines) ?? []
        if !lines.isEmpty {
            // As "Order again" does: the bag is what the link says, and the order says where it came from.
            StorefrontBags.shared.replace(
                lines,
                businessId: page.businessId,
                businessName: page.header.displayName,
                wayIn: link.source.map(StorefrontWayIn.from) ?? viewModel.storefrontWayIn
            )
            openBag(page, pickupAt: link.pickupAt)
        } else if let itemId = link.itemId {
            open(itemId: itemId, on: page)
        } else if link.opensBag {
            openBagIfAny(page)
        }
    }
}

struct StorefrontSheets: ViewModifier {
    @Bindable var presenter: StorefrontPresenter
    let viewModel: BusinessProfileViewModel
    let onBook: @MainActor (BusinessServiceBooking) -> Void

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
            .task(id: page?.hasPublicPage == true) {
                guard let page, page.hasPublicPage else { return }
                // Whatever the app was showing over the last screen closes first.
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                presenter.openWanted(on: page, viewModel: viewModel)
                if let booking = presenter.booking {
                    presenter.booking = nil
                    onBook(booking)
                }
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
