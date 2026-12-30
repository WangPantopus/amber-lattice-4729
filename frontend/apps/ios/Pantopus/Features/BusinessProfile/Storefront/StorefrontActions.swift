//
//  StorefrontActions.swift
//  Pantopus
//
//  What the rows and tiles of a business's storefront do, and which of them a link or Saved asked for.
//

/// What the rows do; the owner's preview leaves them inert.
struct StorefrontActions {
    /// Straight into the bag, for an item with nothing to choose.
    var onAdd: @MainActor (StorefrontItem) -> Void = { _ in }
    /// The item's own sheet: its choices, a note, how many.
    var onOpen: @MainActor (StorefrontItem) -> Void = { _ in }
    var onAskQuote: @MainActor (BusinessServiceRow) -> Void = { _ in }
    var onBook: @MainActor (BusinessServiceBooking) -> Void = { _ in }
    /// Reads the page again, after what it sells couldn't be read.
    var onReload: @MainActor () -> Void = {}
    /// The business's own team buys nothing there.
    var canBuy = true
    /// The one a link or Saved asked for: marked, and brought into view. One further down than a page shows at first comes
    /// first in the list (`showing(_:within:)`).
    var marked: String?
    /// What that took from further down the menu than the page has.
    var further: [StorefrontItem] = []

    /// Tapping the item opens its sheet; one that is sold out can be watched there.
    func opens(_ item: StorefrontItem) -> Bool {
        item.canOrder && canBuy
    }
}

extension Array where Element: Identifiable, Element.ID == String {
    /// The same list, with the one that was asked for first where it isn't among the `count` that show before "See all".
    func showing(_ id: String?, within count: Int) -> [Element] {
        guard let id, let place = firstIndex(where: { $0.id == id }), place >= count else { return self }
        var list = self
        list.insert(list.remove(at: place), at: 0)
        return list
    }
}
