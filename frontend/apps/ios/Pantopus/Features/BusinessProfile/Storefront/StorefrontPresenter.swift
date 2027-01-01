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
    private(set) var searchPlace: String?
    @ObservationIgnored private var searchOwner: String?
    var checkout: StorefrontCheckoutTarget?
    /// A service a search or a link named: its times open over the page.
    var booking: BusinessServiceBooking?
    /// The bag opens once the item's sheet has closed.
    @ObservationIgnored private var opensBagNext: StorefrontCheckoutTarget?
    /// What a link brought to order, while the person's own bag holds something else.
    var replacing: SuggestedBag?
    /// When this page was opened (`StorefrontOpening.take`).
    @ObservationIgnored private let openedAt = Date()
    /// The page was opened by a suggestion: a bag begun on this visit says so.
    @ObservationIgnored var isSuggested = false
    /// The page was opened from beside something sold out at another shop: a bag begun on this visit says so.
    @ObservationIgnored var isElsewhere = false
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
            onReload: { Task { await viewModel.refresh() } },
            canBuy: !page.viewerOnTeam,
            marked: marked,
            further: further
        )
    }

    func add(
        _ line: StorefrontBagLine,
        to page: BusinessProfileContent,
        viewModel: BusinessProfileViewModel,
        at searchPlace: String? = nil
    ) {
        if let searchPlace, !canPickUp(line.itemId, at: searchPlace, on: page, viewModel: viewModel) { return }
        let bags = StorefrontBags.shared
        let isFirst = bags.bag(page.businessId) == nil
        // A batch has one place of its own: a time chosen before it went in was another place's, where that isn't the bag's. At the same
        // place the time stays, and the server says when it doesn't fit.
        if !isFirst, let menu = menu ?? page.storefront, let item = menu.item(line.itemId), item.batch != nil, let soldAt = item.soldAt,
           let place = bags.bag(page.businessId)?.locationId ?? menu.places.first?.id, !soldAt.contains(place) {
            bags.setPickup(nil, businessId: page.businessId)
        }
        bags.add(
            line,
            businessId: page.businessId,
            businessName: page.header.displayName,
            wayIn: isSuggested ? StorefrontWayIn.suggested : isElsewhere ? StorefrontLink.elsewhere : viewModel.storefrontWayIn
        )
        if isFirst, let place = searchPlace ?? suggestedPlace, let menu = menu ?? page.storefront,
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
        guard !page.viewerOnTeam, page.storefront?.isUnread != true else { return nil }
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
        searchPlace = nil
        searchOwner = nil
        checkout = opensBagNext ?? checkout
        opensBagNext = nil
    }

    /// What was asked for before the page was here: the bag, one item, or what a link named.
    func openWanted(on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        if let itemId = marksNext {
            marksNext = nil
            return mark(itemId, on: page, viewModel: viewModel)
        }
        guard let wanted = StorefrontOpening.take(for: [page.businessId, page.header.handle], opened: openedAt) else { return }
        // Its own team buys nothing here: a link to one item shows them where a customer finds it.
        if page.viewerOnTeam {
            if case let .link(link) = wanted, let itemId = link.itemId { mark(itemId, on: page, viewModel: viewModel) }
            return
        }
        switch wanted {
        case .bag: openBagIfAny(page)
        case let .item(id, place): open(itemId: id, at: place, on: page, viewModel: viewModel)
        case let .again(lines): Task { await openHanded(nil, again: lines, on: page, viewModel: viewModel) }
        case let .link(link):
            // Also for a link to one thing, which `openHanded` never sees.
            isElsewhere = link.isElsewhere
            if link.suggestion != nil || !link.entries.isEmpty {
                Task { await openHanded(link, on: page, viewModel: viewModel) }
            } else {
                open(link, on: page, viewModel: viewModel)
            }
        }
    }

    private func openBagIfAny(_ page: BusinessProfileContent) {
        if StorefrontBags.shared.bag(page.businessId) != nil { openBag(page) }
    }

    /// A result can name a different location from the main one. Check the current menu and
    /// the buyer's bag when the item opens and again when they add it.
    private func canPickUp(
        _ id: String,
        at place: String,
        on page: BusinessProfileContent,
        viewModel: BusinessProfileViewModel
    ) -> Bool {
        guard searchOwner == StorefrontBags.shared.account, !page.viewerOnTeam,
              let shop = page.storefront?.adding(further), !shop.isUnread,
              let entry = shop.item(id), entry.canOrder, entry.whyNot == nil,
              shop.places.contains(where: { $0.id == place }), entry.soldAt?.contains(place) ?? true,
              !shop.isPaused(), shop.openNow[place] != false || shop.takesSchedule || entry.batch != nil else {
            viewModel.toastSeconds = 6
            viewModel.toastMessage = "Pickup is unavailable there. Choose another location or item."
            return false
        }
        if let bag = StorefrontBags.shared.bag(page.businessId), Self.place(of: bag, in: shop) != place {
            viewModel.toastSeconds = 6
            viewModel.toastMessage = "Your bag is for a different pickup location. Review it before adding this item."
            return false
        }
        return true
    }

    private func open(itemId: String, at place: String? = nil, on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        if let found = page.storefront?.item(itemId), found.canOrder {
            if let place {
                openResult(found, at: place, on: page, viewModel: viewModel)
            } else {
                item = found
            }
        } else if let place {
            mark(itemId, on: page, viewModel: viewModel, at: place)
        } else {
            booking = page.services.first { $0.id == itemId }?.booking
            if booking == nil { mark(itemId, on: page, viewModel: viewModel) }
        }
    }

    private func openResult(
        _ found: StorefrontItem,
        at place: String,
        on page: BusinessProfileContent,
        viewModel: BusinessProfileViewModel
    ) {
        searchOwner = StorefrontBags.shared.account
        guard canPickUp(found.id, at: place, on: page, viewModel: viewModel) else { return }
        searchPlace = place
        item = found
    }

    /// Marks one thing on the page, which brings it into view. One from further down the menu than the page has is asked for,
    /// and one that isn't sold now is said to be gone, not passed over.
    private func mark(
        _ itemId: String,
        on page: BusinessProfileContent,
        viewModel: BusinessProfileViewModel,
        at place: String? = nil
    ) {
        guard !page.services.contains(where: { $0.id == itemId }) else {
            if place != nil {
                viewModel.toastSeconds = 6
                viewModel.toastMessage = "Pickup is unavailable there. Choose another location or item."
            }
            marked = itemId
            return
        }
        Task {
            // Unread, or not known to be gone: the page is there.
            let owner = StorefrontBags.shared.account
            let answer = await viewModel.menuItems([itemId], places: page.storefront?.places ?? [])
            guard !Task.isCancelled, StorefrontBags.shared.account == owner,
                  case let .loaded(current) = viewModel.state, current.businessId == page.businessId else { return }
            guard let more = answer else {
                if place != nil {
                    viewModel.toastSeconds = 6
                    viewModel.toastMessage = "We couldn’t check the menu. Try again in a moment."
                }
                return
            }
            guard let found = more.first(where: { $0.id == itemId }) else {
                viewModel.toastSeconds = 6
                viewModel.toastMessage = page.services.isEmpty
                    ? "That item isn't for sale right now."
                    : "That item isn't for sale right now. Here's what \(page.header.displayName) has."
                return
            }
            further = more
            marked = itemId
            if let place, item == nil, checkout == nil {
                menu = current.storefront?.adding(more)
                openResult(found, at: place, on: current, viewModel: viewModel)
            }
        }
    }

    private func open(_ link: StorefrontLink, on page: BusinessProfileContent, viewModel: BusinessProfileViewModel) {
        if let itemId = link.itemId {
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
                let pickup = presenter.searchPlace
                StorefrontItemSheet(item: item, shop: page.flatMap { StorefrontShop($0, pickup: pickup) }) { line in
                    if let page { presenter.add(line, to: page, viewModel: viewModel, at: pickup) }
                }
            })
            .sheet(item: $presenter.checkout, onDismiss: { Task { await viewModel.refresh() } }, content: {
                StorefrontCheckoutSheet(target: $0)
            })
            .modifier(ReplacesBag(presenter: presenter))
            .onReceive(NotificationCenter.default.publisher(for: .storefrontOpens)) { _ in presenter.item = nil }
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
