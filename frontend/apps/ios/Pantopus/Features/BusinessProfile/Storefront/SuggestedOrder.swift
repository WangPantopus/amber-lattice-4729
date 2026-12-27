//
//  SuggestedOrder.swift
//  Pantopus
//
//  A bag Pantopus suggested, opened from its link (`docs/product/autopilot-v2/14-ordering-contract.md`, section 5): what the
//  person had in their bag stays unless they say so, what can't be ordered any more is said, and the place and the price
//  are the ones they were shown. Only for a link with the suggestion's mark; every other link opens as before.
//

import SwiftUI

/// A bag waiting for "Replace your bag?".
struct SuggestedBag: Identifiable {
    let bag: StorefrontBag
    let movesPlace: Bool
    let target: StorefrontCheckoutTarget
    /// How many things are in the person's own bag.
    let count: Int

    var id: String {
        bag.businessId
    }

    var question: String {
        "You have \(count) \(count == 1 ? "thing" : "things") from \(bag.businessName) in it."
    }
}

extension StorefrontPresenter {
    /// The thing a suggestion is about needs a choice first: with that made, the bag opens at the place it was found at.
    struct Suggested {
        let itemId: String
        let locationId: String?
        /// Its choices changed since it was shown: said in the bag, too.
        var said: String?
    }

    func openSuggested(
        _ link: StorefrontLink,
        _ suggestion: StorefrontLink.Suggestion,
        on page: BusinessProfileContent,
        viewModel: BusinessProfileViewModel
    ) async {
        isSuggested = true
        guard var storefront = page.storefront else {
            return tell("\(page.header.displayName) isn\u{2019}t taking orders on Pantopus right now.", viewModel)
        }
        let asked = link.asked
        let missing = asked.filter { storefront.item($0) == nil }
        if !missing.isEmpty {
            // Further down a menu too long for its page: asked for by its id, not counted as gone.
            let more = await viewModel.menuItems(missing, places: storefront.places)
            guard !Task.isCancelled else { return }
            guard let more else { return tell("We couldn\u{2019}t check the menu just now. Try again in a moment.", viewModel) }
            storefront = storefront.adding(more)
            menu = storefront
        }
        let place = suggestion.locationId.flatMap { id in storefront.places.first { $0.id == id }?.id }
        let lines = link.lines(from: storefront)
        let gone = asked.filter { id in !lines.contains { $0.itemId == id } }
        if lines.isEmpty {
            suggestedPlace = place
            // Something with a choice to make, or whose choices changed since: the person chooses.
            if asked.count == 1, let item = storefront.item(asked[0]), item.canOrder, item.inStock {
                let hasChanged = !link.entries.isEmpty
                suggested = Suggested(
                    itemId: item.id,
                    locationId: place,
                    said: hasChanged ? "\(item.name) has other choices now, so the price may be another one." : nil
                )
                self.item = item
            } else if !asked.isEmpty {
                tell(Self.words(gone: asked, in: storefront), viewModel)
            }
            return
        }
        guard var target = StorefrontCheckoutTarget(page, menu: storefront, pickupAt: link.pickupAt) else { return }
        // Said in the bag, which covers the page.
        if !gone.isEmpty { target.missing = Self.words(gone: gone, in: storefront) }
        let mine = StorefrontBags.shared.bag(page.businessId)
        var bag = StorefrontBag(
            businessId: page.businessId,
            businessName: page.header.displayName,
            lines: lines,
            wayIn: StorefrontWayIn.suggested,
            locationId: place
        )
        // The price was for all of it.
        bag.seenCents = gone.isEmpty ? suggestion.seenCents : nil
        let waiting = SuggestedBag(
            bag: bag,
            movesPlace: place != nil && place != mine.flatMap { Self.place(of: $0, in: storefront) },
            target: target,
            count: mine?.count ?? 0
        )
        if mine != nil, !StorefrontBags.shared.holdsJust(lines, businessId: page.businessId) {
            replacing = waiting
        } else {
            take(waiting)
        }
    }

    /// It stays long enough to be read: without it the page would only look as if nothing had happened.
    private func tell(_ words: String, _ viewModel: BusinessProfileViewModel) {
        viewModel.toastSeconds = 6
        viewModel.toastMessage = words
    }

    /// Where the checkout picks a bag up: the place chosen, else the first that sells everything in it.
    private static func place(of bag: StorefrontBag, in storefront: Storefront) -> String? {
        bag.locationId ?? (storefront.places.first { place in
            bag.lines.allSatisfy { line in storefront.item(line.itemId)?.soldAt?.contains(place.id) ?? true }
        } ?? storefront.places.first)?.id
    }

    func take(_ waiting: SuggestedBag) {
        StorefrontBags.shared.suggest(waiting.bag, movesPlace: waiting.movesPlace)
        checkout = waiting.target
    }

    /// "Keep mine": the bag as they left it.
    func keepMine(_ waiting: SuggestedBag) {
        var target = waiting.target
        target.pickupAt = nil
        target.missing = nil
        checkout = target
    }

    private static func words(gone: [String], in storefront: Storefront) -> String {
        guard gone.count == 1 else { return "Some of that isn\u{2019}t available any more." }
        guard let item = storefront.item(gone[0]) else { return "That isn\u{2019}t available any more." }
        return item.canOrder && item.inStock
            ? "\(item.name) has other choices now. Add it from the menu."
            : "\(item.name) isn\u{2019}t available any more."
    }
}

/// "Replace your bag?", over the shop's page.
struct ReplacesBag: ViewModifier {
    @Bindable var presenter: StorefrontPresenter

    func body(content: Content) -> some View {
        content.alert(
            "Replace your bag?",
            isPresented: Binding(get: { presenter.replacing != nil }, set: { if !$0 { presenter.replacing = nil } }),
            presenting: presenter.replacing,
            actions: { waiting in
                Button("Replace") { presenter.take(waiting) }
                Button("Keep mine", role: .cancel) { presenter.keepMine(waiting) }
            },
            message: { Text($0.question) }
        )
    }
}
