//
//  StorefrontBag.swift
//  Pantopus
//
//  What a person has put in their bag at each business (Wave D). A bag is kept on the phone, one for each account and
//  business, so it is still there after the app was closed; the server never has one. The prices in it are what the
//  page said when the item went in, for the "View bag" bar only: checkout asks the server for every amount.
//

import Foundation
import Observation

/// A choice an item was made with, as the bag shows it ("16 oz").
struct StorefrontBagOption: Codable, Hashable {
    let id: String
    let name: String
    let priceDeltaCents: Int
}

struct StorefrontBagLine: Codable, Hashable, Identifiable {
    let itemId: String
    var name: String
    var imageURL: String?
    /// The item alone, without its options.
    var priceCents: Int
    var options: [StorefrontBagOption]
    var note: String?
    var quantity: Int

    /// The same item made the same way is one line.
    var id: String {
        ([itemId] + options.map(\.id).sorted() + [note ?? ""]).joined(separator: "|")
    }

    var eachCents: Int {
        options.reduce(priceCents) { $0 + $1.priceDeltaCents }
    }

    /// "16 oz, Oat milk".
    var optionsText: String? {
        options.isEmpty ? nil : options.map(\.name).joined(separator: ", ")
    }

    static let mostOfOne = 99
}

struct StorefrontBag: Codable, Hashable {
    /// A mail coupon the bag carries: one saved from Mail, or a code the person typed.
    struct Coupon: Codable, Hashable {
        var deliveryId: String?
        var code: String?
        var label: String
    }

    /// The order being placed from this bag, so an answer that was lost is asked for again, never ordered twice.
    struct Attempt: Codable, Hashable {
        let requestId: String
        var orderId: String?
        /// What was in the bag it was sent with (`StorefrontBag.contents`): a bag that is another one by now isn't emptied for it.
        var contents: String?

        /// Went out with more than one bag and was never answered: no bag is known to be its own.
        static let unsure = "?"
    }

    /// "Saturday harvest box is $42.00 now", and what it was.
    struct PriceMove: Codable, Hashable {
        let title: String
        let line: String?
    }

    /// The time it will be picked up, when it isn't as soon as possible.
    struct Pickup: Codable, Hashable {
        let startAt: String
        let endAt: String
        /// As it was picked, then as the server says it ("Sun, Dec 20 · 9:00 AM – 9:15 AM").
        var words: String
        /// Chosen for a batch in the bag: gone with it, the time is never quietly dropped for "as soon as possible".
        var forBatch: Bool?
    }

    let businessId: String
    var businessName: String
    var lines: [StorefrontBagLine] = []
    var coupon: Coupon?
    /// They count on a coupon here: an offer brought them, or one came off this bag. Until they take it off themselves.
    var expectsLess: Bool?
    /// Theirs, but it can't be kept for the pickup time that is chosen: back on the bag when that changes.
    var setAside: Coupon?
    /// What they said yes to without their coupon: that total, place and pickup time. Anything else is asked again.
    var agreedTo: String?
    /// A note for the whole order.
    var note = ""
    /// How the person found the business (`StorefrontWayIn`), as it was when the first thing went in.
    var wayIn: String
    /// The server's word that it showed them this business that way (`ShownMarks`): the order sends it. Kept with the bag, as
    /// the app may be closed before they order; nil in a bag from before.
    var originMarks: [String]?
    /// The place to pick it up, when the business has more than one; nil is its main one.
    var locationId: String?
    var pickup: Pickup?
    /// A time was chosen, or came with a link, and can't be had: until they choose another or say "as soon as possible", it is neither.
    var owesTime: Bool?
    /// Brought out to the car, where the shop does that; nil is no.
    var toCar: Bool?
    /// Brought by the shop; nil is no. Only that: where to isn't kept on the phone.
    var delivers: Bool?
    /// Shipped by a carrier instead; nil is no. Never together with `delivers`.
    var ships: Bool?
    /// What Pantopus said this bag costs when it suggested it, until something in the bag changes.
    var seenCents: Int?
    /// What costs more or less than when it was ordered before ("Order again"), until something in the bag changes.
    var priceMove: PriceMove?
    /// A reward from the business's punch card comes off; nil is no. Never together with a coupon.
    var usesReward: Bool?
    /// A gift card on the person's account that pays here, by its id; its code is never kept.
    var giftCardId: String?
    var attempt: Attempt?
    var changedAt = Date()

    var count: Int {
        lines.reduce(0) { $0 + $1.quantity }
    }

    /// Before it is written down: the marks of its own way in, those shown since the app was opened before the ones it has.
    mutating func keepMarks() {
        let own = (originMarks ?? []).filter { ShownMarks.said($0)?.way == wayIn }
        let marks = ShownMarks.newest(ShownMarks.of(businessId, way: wayIn) + own)
        originMarks = marks.isEmpty ? nil : marks
    }

    /// The bag is another one: what was said of its price is over.
    mutating func isAnother() {
        (seenCents, priceMove) = (nil, nil)
    }

    /// An offer's coupon on it, also in a bag from before this was written down, or a coupon that came off it.
    var countsOnCoupon: Bool {
        expectsLess == true || coupon?.deliveryId != nil
    }

    /// Another pickup time: the coupon that couldn't be kept for the last one is tried again.
    mutating func takeCouponBack() {
        guard let setAside, coupon == nil else { return }
        (coupon, self.setAside) = (setAside, nil)
    }

    /// What would be ordered with it: the things in it and how many of each, however they are ordered, where, how and when it is picked
    /// up, its coupon, reward, gift card and note.
    var contents: String {
        let things = lines.map { "\($0.quantity)x\($0.id)" }.sorted()
        let rest = [
            locationId, pickup?.startAt, coupon?.deliveryId ?? coupon?.code, usesReward == true ? "reward" : nil, giftCardId,
            note.trimmingCharacters(in: .whitespacesAndNewlines)
        ]
        // Only named when it is chosen, so that an order sent by an app from before this is still known by its bag.
        let how = ships == true ? ["shipping"] : delivers == true ? ["delivery"] : toCar == true ? ["car"] : []
        return (things + rest.map { $0 ?? "" } + how).joined(separator: "|")
    }

    /// Before a coupon, tax or tip, at the page's prices.
    var roughCents: Int {
        lines.reduce(0) { $0 + $1.eachCents * $1.quantity }
    }
}

/// How a buyer found the business, as the server takes it.
enum StorefrontWayIn {
    static let reorder = "reorder"
    /// Pantopus suggested it.
    static let suggested = StorefrontLink.suggested

    static func from(_ source: BusinessPageSource?) -> String {
        switch source {
        case .directLink, nil: "direct"
        // A visit from mail never makes a buyer one Pantopus brought.
        case .mailOffer, .mailNote: BusinessPageSource.businessPage.rawValue
        case let source?: source.rawValue
        }
    }
}

@Observable
@MainActor
final class StorefrontBags {
    static let shared = StorefrontBags()

    private var bags: [String: StorefrontBag] = [:]
    @ObservationIgnored private(set) var account: String?
    @ObservationIgnored private let defaults: UserDefaults
    /// A bag nobody has touched for this long is gone: its prices and stock say nothing any more.
    private static let keptFor: TimeInterval = 14 * 24 * 60 * 60

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// The bag at this business, or nil when nothing is in it.
    func bag(_ businessId: String) -> StorefrontBag? {
        guard let bag = bags[businessId], !bag.lines.isEmpty else { return nil }
        return bag
    }

    func count(_ itemId: String, at businessId: String) -> Int {
        bags[businessId]?.lines.filter { $0.itemId == itemId }.reduce(0) { $0 + $1.quantity } ?? 0
    }

    /// Reads the signed-in person's bags; someone else's are never shown.
    func signedIn(account new: String?) {
        guard new != account else { return }
        // Somebody else, without a sign-out in between: what was shown to the last one goes too.
        if account != nil { ShownMarks.forget() }
        account = new
        // The app opened, or somebody signed in: a photo of a delivery that waited on this phone goes now.
        if new != nil { DeliveryPhotos.shared.sendWaiting() }
        bags = [:]
        guard let key, let data = defaults.data(forKey: key),
              let kept = try? JSONDecoder().decode([String: StorefrontBag].self, from: data) else { return }
        bags = kept
            .filter {
                (!$0.value.lines.isEmpty || $0.value.coupon != nil || $0.value.attempt != nil) && Date()
                    .timeIntervalSince($0.value.changedAt) < Self.keptFor
            }
    }

    /// Signing out takes every bag off this phone, as it does everything else kept here.
    func signedOut() {
        account = nil
        bags = [:]
        ShownMarks.forget()
        // And a photo at a customer's door that was still waiting to be sent.
        DeliveryPhotos.signedOut()
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(Self.keyPrefix) {
            defaults.removeObject(forKey: key)
        }
    }

    func add(_ line: StorefrontBagLine, businessId: String, businessName: String, wayIn: String) {
        edit(businessId, starting: StorefrontBag(businessId: businessId, businessName: businessName, wayIn: wayIn)) { bag in
            bag.businessName = businessName
            bag.isAnother()
            // Only a coupon waited here: what is in the bag came from the suggestion. Without one, only an order nobody has answered for.
            if bag.lines.isEmpty, wayIn == StorefrontWayIn.suggested || bag.coupon == nil { bag.wayIn = wayIn }
            if let index = bag.lines.firstIndex(where: { $0.id == line.id }) {
                bag.lines[index].quantity = min(StorefrontBagLine.mostOfOne, bag.lines[index].quantity + line.quantity)
                bag.lines[index].priceCents = line.priceCents
            } else {
                bag.lines.append(line)
            }
        }
    }

    /// Puts a whole earlier order in the bag again, in place of what was in it.
    func replace(_ lines: [StorefrontBagLine], businessId: String, businessName: String, wayIn: String) {
        var bag = StorefrontBag(businessId: businessId, businessName: businessName, lines: lines, wayIn: wayIn)
        // An order whose answer was lost, or whose card isn't settled, isn't forgotten with what was in the bag.
        bag.attempt = bags[businessId]?.attempt
        bag.keepMarks()
        bags[businessId] = bag
        save()
    }

    /// What Pantopus suggested, or a link or an earlier order brought, in place of what was in the bag. A coupon they brought stays
    /// theirs, and with the very same things the time they chose stays too, unless it is for another place.
    func suggest(_ suggested: StorefrontBag, movesPlace: Bool) {
        var bag = suggested
        if let mine = bags[suggested.businessId] {
            (bag.coupon, bag.setAside, bag.expectsLess, bag.attempt) = (mine.coupon, mine.setAside, mine.expectsLess, mine.attempt)
            if holdsJust(suggested.lines, businessId: suggested.businessId) {
                bag = mine
                // An order whose answer was lost is asked for again as it was, or it would become a second one.
                if mine.attempt == nil { bag.wayIn = suggested.wayIn }
                (bag.seenCents, bag.priceMove) = (suggested.seenCents, suggested.priceMove)
                if movesPlace {
                    if bag.pickup != nil { bag.owesTime = true }
                    (bag.locationId, bag.pickup) = (suggested.locationId, nil)
                }
            }
        }
        bag.changedAt = Date()
        bag.keepMarks()
        bags[suggested.businessId] = bag
        save()
    }

    /// Whether the bag already holds just these things.
    func holdsJust(_ lines: [StorefrontBagLine], businessId: String) -> Bool {
        let mine = bags[businessId]?.lines ?? []
        return mine.count == lines.count && lines.allSatisfy { line in mine.contains { $0.id == line.id && $0.quantity == line.quantity } }
    }

    func setQuantity(_ quantity: Int, of lineId: String, businessId: String) {
        edit(businessId) { bag in
            guard let index = bag.lines.firstIndex(where: { $0.id == lineId }) else { return }
            bag.isAnother()
            if quantity <= 0 {
                bag.lines.remove(at: index)
            } else {
                bag.lines[index].quantity = min(StorefrontBagLine.mostOfOne, quantity)
            }
        }
    }

    /// The same thing with other options, in its place: with a line that is already the same, they become one.
    func change(_ lineId: String, to line: StorefrontBagLine, businessId: String) {
        edit(businessId) { bag in
            guard bag.lines.contains(where: { $0.id == lineId }) else { return }
            bag.isAnother()
            var line = line
            if line.id != lineId, let twin = bag.lines.firstIndex(where: { $0.id == line.id }) {
                line.quantity = min(StorefrontBagLine.mostOfOne, line.quantity + bag.lines[twin].quantity)
                bag.lines.remove(at: twin)
            }
            if let index = bag.lines.firstIndex(where: { $0.id == lineId }) { bag.lines[index] = line }
        }
    }

    func remove(items ids: Set<String>, businessId: String) {
        edit(businessId) { bag in
            bag.lines.removeAll { ids.contains($0.itemId) }
            bag.isAnother()
        }
    }

    /// The coupon a mail offer opened the storefront with. A bag may not be there yet: it waits for the first item.
    func attach(_ coupon: StorefrontBag.Coupon, businessId: String, businessName: String) {
        let wayIn = BusinessPageSource.mailCoupon.rawValue
        edit(businessId, starting: StorefrontBag(businessId: businessId, businessName: businessName, wayIn: wayIn)) { bag in
            bag.coupon = coupon
            (bag.expectsLess, bag.setAside, bag.agreedTo) = (true, nil, nil)
            bag.usesReward = nil
            bag.wayIn = wayIn
        }
    }

    /// Another coupon, or none, by their own hand: none is their choice to pay without one. One thing comes off an order: a coupon
    /// puts a reward back on its card.
    func setCoupon(_ coupon: StorefrontBag.Coupon?, businessId: String) {
        edit(businessId) { bag in
            bag.coupon = coupon
            bag.expectsLess = coupon?.deliveryId != nil || (coupon != nil && bag.expectsLess == true) ? true : nil
            (bag.setAside, bag.agreedTo) = (nil, nil)
            if coupon != nil { bag.usesReward = nil }
        }
    }

    /// Their coupon comes off this order, as the server names it.
    func countCoupon(as label: String, businessId: String) {
        edit(businessId) { bag in
            bag.coupon?.label = label
            bag.expectsLess = true
        }
    }

    /// Their coupon doesn't come off. A code that never did is only refused; one they count on is set aside, for another pickup
    /// time, or gone.
    func loseCoupon(forLater: Bool, businessId: String) {
        edit(businessId) { bag in
            bag.setAside = forLater ? bag.coupon : nil
            (bag.coupon, bag.agreedTo) = (nil, nil)
        }
    }

    func agree(to asked: String, businessId: String) {
        edit(businessId) { $0.agreedTo = asked }
    }

    func setReward(_ on: Bool, businessId: String) {
        edit(businessId) { bag in
            bag.usesReward = on ? true : nil
            if on { (bag.coupon, bag.expectsLess, bag.setAside) = (nil, nil, nil) }
        }
    }

    func setGiftCard(_ id: String?, businessId: String) {
        edit(businessId) { $0.giftCardId = id }
    }

    func setNote(_ note: String, businessId: String) {
        edit(businessId) { $0.note = note }
    }

    /// Another place has its own hours, so the time is chosen again.
    func setLocation(_ locationId: String?, businessId: String) {
        edit(businessId) { bag in
            bag.locationId = locationId
            if bag.pickup != nil { bag.owesTime = true }
            bag.pickup = nil
            bag.isAnother()
            bag.takeCouponBack()
        }
    }

    /// The time they chose; nil is their own word for "as soon as possible".
    func setPickup(_ pickup: StorefrontBag.Pickup?, businessId: String) {
        edit(businessId) { bag in
            if bag.pickup?.startAt != pickup?.startAt { bag.takeCouponBack() }
            bag.pickup = pickup
            bag.owesTime = nil
        }
    }

    /// Their time can't be had: it is chosen again, and never becomes "as soon as possible" by itself, also once the app was closed.
    func loseTime(businessId: String) {
        edit(businessId) { bag in
            if bag.pickup != nil { bag.takeCouponBack() }
            bag.pickup = nil
            bag.owesTime = true
        }
    }

    func setToCar(_ toCar: Bool, businessId: String) {
        edit(businessId) { $0.toCar = toCar ? true : nil }
    }

    /// Brought or shipped (`way`), or picked up after all (nil). Where that is `another` way than before, a coupon that couldn't
    /// be kept for the last one is tried again: the bag is priced anew then.
    func setSent(_ way: FulfillmentWay?, another: Bool = false, businessId: String) {
        edit(businessId) { bag in
            bag.delivers = way == .delivery ? true : nil
            bag.ships = way == .shipping ? true : nil
            if another { bag.takeCouponBack() }
        }
    }

    func setAttempt(_ attempt: StorefrontBag.Attempt, businessId: String) {
        edit(businessId) { $0.attempt = attempt }
    }

    /// The server's answer to a request: the order it made, and the bag that is known to be its own. Only that request is told, of
    /// the person who sent it.
    func made(_ orderId: String, by requestId: String, with contents: String? = nil, businessId: String, account asked: String?) {
        guard asked == account, bags[businessId]?.attempt?.requestId == requestId else { return }
        edit(businessId) { bag in
            bag.attempt?.orderId = orderId
            if let contents { bag.attempt?.contents = contents }
        }
    }

    /// That order, or a request nothing was made of, is off file. Another one begun meanwhile stays.
    func drop(order orderId: String? = nil, request requestId: String? = nil, businessId: String, account asked: String?) {
        guard asked == account, let attempt = bags[businessId]?.attempt else { return }
        guard orderId.map({ $0 == attempt.orderId }) ?? (requestId == attempt.requestId) else { return }
        edit(businessId) { $0.attempt = nil }
    }

    /// The order was placed, or the person emptied it.
    func empty(_ businessId: String) {
        bags[businessId] = nil
        save()
    }

    /// The coupon waiting at a business with nothing in the bag yet.
    func waitingCoupon(_ businessId: String) -> StorefrontBag.Coupon? {
        bags[businessId]?.coupon
    }

    private func edit(_ businessId: String, starting new: StorefrontBag? = nil, _ change: (inout StorefrontBag) -> Void) {
        guard var bag = bags[businessId] ?? new else { return }
        change(&bag)
        bag.changedAt = Date()
        bag.keepMarks()
        // An empty bag keeps only a coupon that is waiting for its first item, and an order nobody has answered for.
        if bag.lines.isEmpty, bag.coupon == nil {
            var left = StorefrontBag(businessId: businessId, businessName: bag.businessName, wayIn: bag.wayIn)
            left.attempt = bag.attempt
            bags[businessId] = left.attempt == nil ? nil : left
        } else {
            bags[businessId] = bag
        }
        save()
    }

    private static let keyPrefix = "pantopus.storefront.bags."

    private var key: String? {
        account.map { Self.keyPrefix + $0 }
    }

    private func save() {
        guard let key else { return }
        if bags.isEmpty {
            defaults.removeObject(forKey: key)
        } else if let data = try? JSONEncoder().encode(bags) {
            defaults.set(data, forKey: key)
        }
    }
}
