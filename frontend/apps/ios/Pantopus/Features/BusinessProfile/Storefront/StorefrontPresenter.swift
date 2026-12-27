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
    /// What Pantopus suggested, while the person's own bag holds something else.
    var replacing: SuggestedBag?
    /// When this page was opened (`StorefrontOpening.take`).
    @ObservationIgnored private let openedAt = Date()
    /// The page was opened by a suggestion: a bag begun on this visit says so.
    @ObservationIgnored var isSuggested = false
    @ObservationIgnored var suggested: Suggested?
    /// The place "Order from them" was about: a bag that begins on this visit starts there, where it sells that.
    @ObservationIgnored var suggestedPlace: String?
    /// The page's menu with what a suggestion named from further down it.
    @ObservationIgnored var menu: Storefront?
    /// The thing a link or Saved asked for, marked on the page; and what it took from further down the menu than the page has.
    private(set) var marked: String?
    private(set) var further: [StorefrontItem] = []
    /// Asked for by the screen that opened the page.
    @ObservationIgnored private var marksNext: String?

    init(marking itemId: String? = nil) {
        marksNext = itemId
    }

    func actions(for page: BusinessProfileContent, viewModel: BusinessProfileViewModel) -> StorefrontActions {
        StorefrontActions(
            onAdd: { self.add(StorefrontBagLine(one: $0), to: page, viewModel: viewModel) },
            onOpen: { self.item = $0 },
            canBuy: !page.viewerOnTeam,
            marked: marked,
            further: further
        )
    }

    func add(_ line: StorefrontBagLine, to page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        let bags = StorefrontBags.shared
        let isFirst = bags.bag(page.businessId) == nil
        bags.add(
            line,
            businessId: page.businessId,
            businessName: page.header.displayName,
            wayIn: isSuggested ? StorefrontWayIn.suggested : viewModel.storefrontWayIn
        )
        if isFirst, let place = suggestedPlace, let menu = menu ?? page.storefront,
           menu.item(line.itemId)?.soldAt?.contains(place) ?? true {
            bags.setLocation(place, businessId: page.businessId)
        }
        guard let suggested, suggested.itemId == line.itemId else { return }
        self.suggested = nil
        if isFirst, let place = suggested.locationId { bags.setLocation(place, businessId: page.businessId) }
        openBag(page, saying: suggested.said)
    }

    /// "View bag"; nil for the business's own team, which buys nothing here.
    func bagAction(for page: BusinessProfileContent) -> (@MainActor () -> Void)? {
        guard !page.viewerOnTeam else { return nil }
        return { self.openBag(page) }
    }

    func openBag(_ page: BusinessProfileContent, pickupAt: Date? = nil, saying words: String? = nil) {
        guard var target = StorefrontCheckoutTarget(page, menu: menu, pickupAt: pickupAt) else { return }
        target.missing = words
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
        if let itemId = marksNext {
            marksNext = nil
            return mark(itemId, on: page, viewModel: viewModel)
        }
        guard !page.viewerOnTeam,
              let wanted = StorefrontOpening.take(for: [page.businessId, page.header.handle], opened: openedAt) else { return }
        switch wanted {
        case .bag: openBagIfAny(page)
        case let .item(id): open(itemId: id, on: page, viewModel: viewModel)
        case let .link(link):
            if let suggestion = link.suggestion {
                Task { await openSuggested(link, suggestion, on: page, viewModel: viewModel) }
            } else {
                open(link, on: page, viewModel: viewModel)
            }
        }
    }

    private func openBagIfAny(_ page: BusinessProfileContent) {
        if StorefrontBags.shared.bag(page.businessId) != nil { openBag(page) }
    }

    private func open(itemId: String, on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        if let found = page.storefront?.item(itemId), found.canOrder, found.inStock {
            item = found
        } else {
            booking = page.services.first { $0.id == itemId }?.booking
            if booking == nil { mark(itemId, on: page, viewModel: viewModel) }
        }
    }

    /// Marks one thing on the page, which brings it into view. One from further down the menu than the page has is asked for.
    private func mark(_ itemId: String, on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        guard !page.services.contains(where: { $0.id == itemId }) else {
            marked = itemId
            return
        }
        Task {
            guard let more = await viewModel.menuItems([itemId], places: page.storefront?.places ?? []), !more.isEmpty else { return }
            further = more
            marked = itemId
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
            open(itemId: itemId, on: page, viewModel: viewModel)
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
            .modifier(ReplacesBag(presenter: presenter))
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
