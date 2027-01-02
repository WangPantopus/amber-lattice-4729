//
//  Storefront.swift
//  Pantopus
//
//  A business's page as a shop (Wave D): what it sells, in the order it lists it, and where orders are picked up.
//  Built from the public page's answer while the business takes orders and sells something; otherwise there is no
//  storefront and the page keeps its Services list.
//

import Foundation

struct StorefrontItem: Hashable, Identifiable {
    /// The catalog row as the Services list draws it, with its own Book or Ask for a quote.
    let service: BusinessServiceRow
    let priceCents: Int?
    let imageURL: URL?
    let category: String?
    let canOrder: Bool
    let inStock: Bool
    let lowStock: Bool
    /// Counted by hand a while ago: it may have run out since.
    var stockUnsure = false
    /// Where orders are accepted right away, one with this waits for the shop.
    var looksFirst = false
    var prepMinutes: Int?
    private(set) var options: [StorefrontModifierGroupDTO]
    /// The locations it is sold at; nil is every one.
    var soldAt: [String]?
    /// "Only at Downtown, Camas".
    var onlyAt: String?
    /// "Ships too", "Pickup only": where the shop has more ways than pickup.
    var waysText: String?
    /// Its pickup window and last moment to order, where it is offered as a batch.
    var batch: ItemBatchDTO?
    /// What it costs brought, and when it can come first; nil unless the shop brings it.
    var delivery: ItemDeliveryDTO?
    var shipping: ItemShippingDTO?
    var returns: ReturnRuleDTO?

    var id: String {
        service.id
    }

    var name: String {
        service.name
    }

    func matches(_ words: SearchWords) -> Bool {
        words.match(name, service.detail, category)
    }

    /// With this option sold out: the server just said so, and the page it was read from may be a few minutes old.
    func soldOut(_ optionId: String?) -> Self {
        guard let optionId else { return self }
        var item = self
        item.options = options.map { group in
            StorefrontModifierGroupDTO(
                id: group.id,
                name: group.name,
                required: group.required,
                maxSelect: group.maxSelect,
                options: group.options.map { option in
                    var option = option
                    if option.id == optionId { option.soldOut = true }
                    return option
                }
            )
        }
        return item
    }
}

extension StorefrontItem {
    /// Why it can't be had.
    enum WhyNot: Hashable {
        case soldOut
        /// Its batch's last moment to order has passed.
        case closed
        /// The shop stopped its batch.
        case off

        /// On its row, and in the bag.
        var words: String {
            switch self {
            case .soldOut: "Sold out"
            case .closed: "Orders closed"
            case .off: "Not offered right now"
            }
        }
    }

    /// Nil while it can be had.
    var whyNot: WhyNot? {
        switch batch?.state() {
        case .closed: .closed
        case .off: .off
        case .open, nil: inStock ? nil : .soldOut
        }
    }

    /// Its delivery as its page says it: nothing while the shop takes no orders, or while this can't be had.
    func shownDelivery(isPaused: Bool) -> ItemDeliveryDTO? {
        isPaused || !canOrder || whyNot != nil ? nil : delivery
    }

    func shownShipping(isPaused: Bool) -> ItemShippingDTO? {
        isPaused || !canOrder || whyNot != nil ? nil : shipping
    }

    /// `fields`: what the catalog row says about being ordered. `places`: where the business sells.
    init(
        _ item: BusinessCatalogItemDTO,
        service: BusinessServiceRow,
        fields: StorefrontItemFieldsDTO?,
        places: [Storefront.Place] = []
    ) {
        self.init(
            service: service,
            priceCents: item.priceCents,
            imageURL: item.imageURL.flatMap(URL.init(string:)),
            category: fields?.categoryName.flatMap { $0.isEmpty ? nil : $0 },
            canOrder: fields?.isOrderable == true && item.priceCents != nil,
            inStock: fields?.inStock ?? true,
            lowStock: fields?.lowStock ?? false,
            stockUnsure: fields?.stockUnsure ?? false,
            looksFirst: fields?.looksFirst ?? false,
            prepMinutes: fields?.prepMinutes,
            options: fields?.modifiers.filter { !$0.options.isEmpty } ?? [],
            soldAt: fields?.soldAt,
            onlyAt: SoldAt.words(fields?.soldAt, of: places),
            waysText: fields?.waysText,
            batch: fields?.batch,
            delivery: fields?.delivery,
            shipping: fields?.shipping,
            returns: fields?.returns
        )
    }
}

struct Storefront: Hashable {
    struct Place: Hashable, Identifiable {
        let id: String
        let name: String
        let address: String?
        /// Where its clock is, when it says so.
        var timezone: String?
        /// Where an order goes that names no location.
        var isMain = true
        /// Where to come and to park there, where one of the shop's locations has words of its own.
        var words: LocationWordsDTO?
    }

    let commerce: StorefrontCommerceDTO
    private(set) var items: [StorefrontItem]
    /// In the order the items come.
    let categories: [String]
    /// Where it can be picked up; more than one only for a business with several places people go to.
    let places: [Place]
    /// Current hours from the public page, including holiday exceptions.
    let openNow: [String: Bool]

    /// What can be ordered couldn't be read this time: its items may stand here, and nothing can be bought.
    var isUnread: Bool {
        commerce.catalogUnread
    }

    /// Enough items that finding one is worth a search box.
    var isLong: Bool {
        items.count >= 20
    }

    /// At least half of what it sells has a photo, so a page of photos shows more than a list of names.
    var hasPhotos: Bool {
        2 * items.count { $0.imageURL != nil } >= items.count
    }

    func item(_ id: String) -> StorefrontItem? {
        items.first { $0.id == id }
    }

    /// With things from further down its menu.
    func adding(_ more: [StorefrontItem]) -> Storefront {
        var whole = self
        whole.items += more.filter { item($0.id) == nil }
        return whole
    }

    /// The business paused its orders, and isn't back yet: none is taken, for now or for later.
    func isPaused(now: Date = Date()) -> Bool {
        StorefrontTime.date(commerce.pausedUntil).map { $0 > now } ?? false
    }

    /// An order can be placed for a time the buyer chooses.
    var takesSchedule: Bool {
        commerce.scheduledPickup && !isPaused()
    }

    /// Closed by its hours, and still taking orders for later.
    var isOpenForLater: Bool {
        takesSchedule && !commerce.openForOrdersNow && (commerce.prepaidAvailable || commerce.payAtPickupAvailable)
    }

    /// Closed by its hours, with something on the menu that has a pickup time of its own and can still be ordered for it.
    var isOpenForBatch: Bool {
        !isPaused() && !commerce.openForOrdersNow && (commerce.prepaidAvailable || commerce.payAtPickupAvailable)
            && items.contains { $0.canOrder && $0.batch != nil && $0.whyNot == nil }
    }

    /// "Not taking orders right now. Back at 2:30 PM." while it is paused or closed; nil while orders are taken.
    func closedLine(now: Date = Date()) -> String? {
        if let back = StorefrontTime.date(commerce.pausedUntil), back > now {
            return "Not taking orders right now \u{2014} back \(StorefrontTime.backWords(back, now: now))."
        }
        if isOpenForLater { return "Closed right now. You can still order and choose when to pick it up." }
        if isOpenForBatch { return "Closed right now. You can still order what shows a pickup time." }
        return commerce.openForOrdersNow ? nil : "Not taking orders right now. You can fill your bag and order when they open."
    }

    /// Nil unless the business takes orders and something can be ordered, or that couldn't be read.
    @MainActor
    init?(_ page: BusinessPublicResponse, services: [BusinessServiceRow]) {
        guard let commerce = page.commerce,
              commerce.catalogUnread || (commerce.orderingEnabled && page.storefrontItems.values.contains(where: \.isOrderable))
        else { return nil }
        self.commerce = commerce
        openNow = page.openNow
        let everywhere = page.locations.map(Place.init)
        let rows = Dictionary(services.map { ($0.id, $0) }) { first, _ in first }
        items = page.catalog.compactMap { item in
            rows[item.id].map {
                StorefrontItem(item, service: $0, fields: page.storefrontItems[item.id], places: everywhere)
            }
        }
        var seen: Set<String> = []
        categories = items.compactMap(\.category).filter { seen.insert($0).inserted }
        let visited = page.locations.filter { !$0.isApproximateHome && $0.streetLine != nil }
        // The main one first: an order goes there unless another is chosen.
        places = (visited.filter { $0.isPrimary == true } + visited.filter { $0.isPrimary != true }).map { location in
            var place = Place(location)
            place.words = commerce.locationWords.first { $0.locationId == place.id }
            return place
        }
    }
}
