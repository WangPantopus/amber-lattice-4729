//
//  SuggestedOrder.swift
//  Pantopus
//
//  A bag a link brings: Pantopus's own suggestion (`docs/product/autopilot-v2/14-ordering-contract.md`, section 5), or one an
//  outside assistant put together; and an earlier order again. What the person had in their bag stays unless they say so,
//  and what can't be ordered any more is said. With a suggestion the place and the price are the ones they were shown.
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
    /// The thing a link is about needs a choice first: with that made, the bag opens at the place it was found at.
    struct Suggested {
        let itemId: String
        let locationId: String?
        /// Its choices changed since it was shown: said in the bag, too.
        var said: String?
    }

    /// `again`: an earlier order's things, by the names and at the prices of then; it comes without a link.
    func openHanded(
        _ link: StorefrontLink?,
        again: [StorefrontBagLine] = [],
        on page: BusinessProfileContent,
        viewModel: BusinessProfileViewModel
    ) async {
        let suggestion = link?.suggestion
        isSuggested = suggestion != nil
        isElsewhere = link?.isElsewhere == true
        guard var storefront = page.storefront else {
            return tell("\(page.header.displayName) isn\u{2019}t taking orders on Pantopus right now.", viewModel)
        }
        // Nothing is called gone while what can be ordered couldn't be read; the page says so, with "Try again".
        guard !storefront.isUnread else {
            return tell("We couldn\u{2019}t check the menu just now. Try again in a moment.", viewModel)
        }
        let asked = link?.asked ?? again.reduce(into: []) { ids, line in if !ids.contains(line.itemId) { ids.append(line.itemId) } }
        let missing = asked.filter { storefront.item($0) == nil }
        if !missing.isEmpty {
            // Further down a menu too long for its page: asked for by its id, not counted as gone.
            let owner = StorefrontBags.shared.account
            let more = await viewModel.menuItems(missing, places: storefront.places)
            // Somebody else signed in meanwhile: the link was not theirs.
            guard !Task.isCancelled, owner == StorefrontBags.shared.account else { return }
            guard let more else { return tell("We couldn\u{2019}t check the menu just now. Try again in a moment.", viewModel) }
            storefront = storefront.adding(more)
            menu = storefront
        }
        let place = suggestion?.locationId.flatMap { id in storefront.places.first { $0.id == id }?.id }
        let lines = link?.lines(from: storefront) ?? again.compactMap { Self.now($0, in: storefront) }
        let names = Dictionary(again.map { ($0.itemId, $0.name) }) { first, _ in first }
        let gone = asked.filter { id in !lines.contains { $0.itemId == id } }
        if lines.isEmpty {
            suggestedPlace = place
            // Something with a choice to make, or whose choices changed since: the person chooses. Sold out, its own sheet says so and
            // what can be done, not a word that fades.
            if asked.count == 1, let item = storefront.item(asked[0]), item.canOrder {
                let hasChanged = link?.entries.isEmpty == false
                suggested = item.whyNot != nil ? nil : Suggested(
                    itemId: item.id,
                    locationId: place,
                    said: hasChanged ? "\(item.name) has other choices now, so the price may be another one." : nil
                )
                self.item = item
            } else if !asked.isEmpty {
                tell(Self.words(gone: asked, in: storefront, names: names), viewModel)
            }
            return
        }
        guard var target = StorefrontCheckoutTarget(page, menu: storefront, pickupAt: link?.pickupAt) else { return }
        // Said in the bag, which covers the page.
        if !gone.isEmpty { target.missing = Self.words(gone: gone, in: storefront, names: names) }
        let mine = StorefrontBags.shared.bag(page.businessId)
        var bag = StorefrontBag(
            businessId: page.businessId,
            businessName: page.header.displayName,
            lines: lines,
            wayIn: wayIn(link, viewModel),
            locationId: place
        )
        // The price was for all of it.
        bag.seenCents = gone.isEmpty ? suggestion?.seenCents : nil
        bag.priceMove = Self.moves(from: again, to: lines, in: storefront)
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

    private func wayIn(_ link: StorefrontLink?, _ viewModel: BusinessProfileViewModel) -> String {
        guard let link else { return StorefrontWayIn.reorder }
        if isSuggested { return StorefrontWayIn.suggested }
        if isElsewhere { return StorefrontWayIn.elsewhere }
        return link.source.map(StorefrontWayIn.from) ?? viewModel.storefrontWayIn
    }

    /// An earlier order's thing as it is sold now; nil when it isn't. Choices it has no more stay: the bag offers "Choose again".
    private static func now(_ line: StorefrontBagLine, in storefront: Storefront) -> StorefrontBagLine? {
        guard let item = storefront.item(line.itemId), item.canOrder, item.inStock else { return nil }
        let choices = Dictionary(item.options.flatMap(\.options).map { ($0.id, $0) }) { first, _ in first }
        var now = line
        (now.name, now.imageURL, now.priceCents) = (item.name, item.imageURL?.absoluteString, item.priceCents ?? line.priceCents)
        now.options = line.options.map { option in
            choices[option.id].map { StorefrontBagOption(id: $0.id, name: $0.name, priceDeltaCents: $0.priceDeltaCents) } ?? option
        }
        return now
    }

    /// Which of an earlier order's things have another price by now, options included; nil when none has.
    private static func moves(
        from then: [StorefrontBagLine],
        to lines: [StorefrontBagLine],
        in storefront: Storefront
    ) -> StorefrontBag.PriceMove? {
        let moved = then.compactMap { was -> (was: String, now: StorefrontBagLine)? in
            guard let line = lines.first(where: { $0.id == was.id }), line.eachCents != was.eachCents,
                  let choices = storefront.item(was.itemId)?.options.flatMap(\.options).map(\.id),
                  Set(was.options.map(\.id)).isSubset(of: choices) else { return nil }
            return (BusinessMoneyFormat.money(was.eachCents), line)
        }
        func isNow(_ line: StorefrontBagLine) -> String {
            "\(line.name) is \(BusinessMoneyFormat.money(line.eachCents))"
        }
        guard let first = moved.first else { return nil }
        guard moved.count > 1 else {
            return .init(title: "\(isNow(first.now)) now", line: "It was \(first.was) when you ordered it.")
        }
        return .init(
            title: "\(moved.count) prices changed since you ordered",
            line: moved.map { "\(isNow($0.now)), it was \($0.was)." }.joined(separator: " ")
        )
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

    /// What can't go in the bag as the link asks, by name where the shop still shows it, or where the earlier order had one (`names`).
    private static func words(gone: [String], in storefront: Storefront, names: [String: String] = [:]) -> String {
        let shown = gone.compactMap(storefront.item)
        let changed = shown.filter { $0.canOrder && $0.whyNot == nil }.map(\.name)
        let soldOut = shown.filter { $0.canOrder && $0.whyNot == .soldOut }.map(\.name)
        // A batch whose orders closed, or were stopped, didn't run out.
        let closed = shown.filter { $0.canOrder && ($0.whyNot == .closed || $0.whyNot == .off) }.map(\.name)
        let off = gone.compactMap { id in
            storefront.item(id).map { $0.canOrder ? nil : $0.name } ?? names[id]
        }
        let unnamed = gone.count - changed.count - soldOut.count - closed.count - off.count
        var words: [String] = []
        if !soldOut.isEmpty {
            words.append("\(listed(soldOut)) \(soldOut.count > 1 ? "are" : "is") sold out right now.")
        }
        if !closed.isEmpty { words.append("\(listed(closed)) can\u{2019}t be ordered right now.") }
        if !off.isEmpty {
            let verb = off.count + unnamed > 1 ? "aren\u{2019}t" : "isn\u{2019}t"
            words.append("\(listed(off, unnamed: unnamed)) \(verb) available any more.")
        } else if unnamed > 1 {
            words.append("\(unnamed) of those things aren\u{2019}t available any more.")
        } else if unnamed == 1 {
            words.append("\(gone.count > 1 ? "One of those things" : "That") isn\u{2019}t available any more.")
        }
        if !changed.isEmpty {
            let many = changed.count > 1
            words.append("\(listed(changed)) \(many ? "have" : "has") other choices now. Add \(many ? "them" : "it") from the menu.")
        }
        return words.joined(separator: " ")
    }

    /// "Jam", "Jam and eggs", "Jam, eggs and 2 more": the first three by name, the rest counted.
    private static func listed(_ names: [String], unnamed: Int = 0) -> String {
        var shown = Array(names.prefix(3))
        let rest = names.count - shown.count + unnamed
        if rest > 0 { shown.append("\(rest) more") }
        guard shown.count > 1, let last = shown.last else { return shown.first ?? "" }
        return "\(shown.dropLast().joined(separator: ", ")) and \(last)"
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
