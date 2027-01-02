//
//  StorefrontCheckoutModel+Delivery.swift
//  Pantopus
//
//  Picked up, brought by the shop, or shipped. The server says with every price whether this bag can go that way, to that home and,
//  for one brought, when; where it can't, the bag is for pickup again and says why, with a way on. A shop that only has pickup says
//  nothing of it, and nothing shows.
//

import Foundation

extension StorefrontCheckoutModel {
    /// It goes to their home: the shop brings it, or ships it.
    var isBringing: Bool {
        delivery.isOn
    }

    /// Sent by a carrier: no time is chosen for it.
    var isShipping: Bool {
        delivery.isOn && delivery.sentBy == .shipping
    }

    /// Nothing is missing for a bag that goes to them: where to, when if it is brought, and its tax. And what is on screen was
    /// priced for the way it goes.
    func isReadyToBring(_ preview: StorefrontPreviewDTO) -> Bool {
        guard isBringing else { return preview.fulfillment == nil }
        return delivery.address != nil && !delivery.isTyping && delivery.refused == nil && (isShipping || delivery.time != nil)
            && preview.fulfillment?.taxKnown == true && (preview.fulfillment?.way ?? .delivery) == delivery.sentBy
    }

    // MARK: - Choosing

    func get(by way: FulfillmentWay) {
        guard !isPlacing else { return }
        guard way != .pickup else { return bring(nil) }
        // What stands in the way of this very bag is known already: said at once, and the bag stays as it is. A home that didn't do is
        // no such thing: another one is theirs to choose.
        let known = delivery.way(way)?.reason.map { BagDelivery.Reason(rawValue: $0) ?? .closed }
        if let known, !known.isAboutHome {
            cannotBring(.init(reason: known, way: way))
        } else if delivery.homes?.isEmpty == true {
            cannotBring(.init(reason: .needsHome, way: way))
        } else {
            bring(way)
        }
    }

    /// Delivery or shipping, or nil for pickup.
    private func bring(_ way: FulfillmentWay?) {
        delivery.not = nil
        let isAnother = (delivery.isOn ? delivery.sentBy : nil) != way
        delivery.isOn = way != nil
        if let way { delivery.sentBy = way }
        bags.setSent(way, another: isAnother, businessId: businessId)
        if way != nil { readHomes() } else { backToPickupTime() }
        if isAnother { changed(after: .zero) }
    }

    /// It can't be brought or shipped after all: the bag is for pickup, and says why.
    func cannotBring(_ not: BagDelivery.Not) {
        let wasOn = delivery.isOn
        delivery.not = not
        delivery.isOn = false
        // Adding a home brings them back to the way they chose.
        bags.setSent(not.reason == .needsHome ? not.way : nil, another: wasOn, businessId: businessId)
        if not.reason?.isAboutHome == true { delivery.go(to: nil) }
        guard wasOn else { return }
        backToPickupTime()
        changed(after: .zero)
    }

    /// The pickup time they had, or have to choose.
    private func backToPickupTime() {
        isScheduling = isScheduling || bag?.pickup != nil || mustSchedule
    }

    func pickItUp() {
        bring(nil)
    }

    /// "Add something small", or a home first: opened again, the bag goes the way they chose.
    func bringNextTime() {
        bags.setSent(delivery.not?.way ?? delivery.sentBy, businessId: businessId)
    }

    /// What the shop doesn't bring or ship goes, and the rest goes that way.
    func takeOutNotBrought() {
        let way = delivery.not?.way ?? delivery.sentBy
        for line in linesNotBrought {
            bags.setQuantity(0, of: line.id, businessId: businessId)
        }
        bring(way)
    }

    var linesNotBrought: [StorefrontBagLine] {
        let way = delivery.not?.way ?? delivery.sentBy
        let ids = delivery.way(way)?.blockedItemIds ?? delivery.not?.said?.blockedItemIds ?? []
        return bag?.lines.filter { ids.contains($0.itemId) } ?? []
    }

    /// None of it is sold at the location that is chosen: that comes first, and another one can be chosen.
    var isNothingHere: Bool {
        bag.map { !$0.lines.isEmpty && linesNotHere.count == $0.lines.count } ?? false
    }

    // MARK: - Where to

    func bring(to home: BagDelivery.Home?) {
        delivery.go(to: home)
        changed(after: .zero)
    }

    func finishTyping() {
        if delivery.done() { changed(after: .zero) }
    }

    /// Their homes on Pantopus, read once there is something to choose. The list kept here can be older than a home they just added.
    func readHomes() {
        guard delivery.homes == nil, homesTask == nil else { return }
        delivery.homesFailed = false
        delivery.name = accountName
        homesTask = Task { [weak self] in
            guard let self else { return }
            let store = ScreenStore.store(for: api)
            var list = try? await HomesStoreReads.myHomes(store: store).value.homes
            if let read = list, Self.usable(read).isEmpty {
                list = await (try? HomesStoreReads.myHomes(store: store, force: true).value.homes) ?? read
            }
            homesTask = nil
            guard owner == bags.account else { return }
            guard let list else {
                delivery.homesFailed = true
                return
            }
            take(list)
        }
    }

    private func take(_ list: [MyHome]) {
        let homes = Self.usable(list)
        delivery.homes = homes
        delivery.hasWaitingHome = list.contains { $0.accessKind == "verification" }
        if homes.isEmpty {
            if isBringing { cannotBring(.init(reason: .needsHome, way: delivery.sentBy)) }
        } else if let not = delivery.not, not.reason == .needsHome {
            bring(not.way)
        }
    }

    /// Those whose address they can see: one they only asked to join, or still have to prove, has none here.
    private static func usable(_ list: [MyHome]) -> [BagDelivery.Home] {
        list.compactMap { entry in
            let home = entry.home
            guard let street = home.address, let city = home.city, let state = home.state, let zip = home.zipcode,
                  ![street, city, state, zip].contains(where: \.isEmpty) else { return nil }
            let title = home.name ?? ""
            return .init(
                id: home.id,
                title: title.isEmpty ? "Home" : title,
                street: street,
                unit: home.address2 ?? "",
                city: city,
                state: state,
                zip: zip
            )
        }
    }

    private var accountName: String {
        guard case let .signedIn(user) = AuthManager.shared.state else { return "" }
        return user.displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    // MARK: - When

    func pick(_ slot: DeliverySlotDTO) {
        delivery.pick(slot, own: true)
        changed(after: .zero)
    }

    private static func timeWords(_ code: StorefrontRefusalCode?) -> String {
        code == .slotFull
            ? "That delivery time just filled up. Choose another time."
            : "That delivery time is no longer available. Choose another time."
    }

    /// The time it is brought at; none goes with a parcel, whatever was chosen for a delivery before.
    var deliveryTime: DeliverySlotDTO? {
        isShipping ? nil : delivery.time
    }

    // MARK: - What the server says

    /// Both ways as the server just priced them. False when this answer isn't shown: the bag is for pickup again, or is asked about anew.
    func takeWays(_ answer: StorefrontPreviewDTO) -> Bool {
        delivery.ways = answer.ways
        guard isBringing else {
            if !answer.ways.isEmpty { readHomes() }
            followBag()
            return true
        }
        readHomes()
        if delivery.homes?.isEmpty == true {
            cannotBring(.init(reason: .needsHome, way: delivery.sentBy))
            return false
        }
        guard let said = answer.fulfillment else { return true }
        if let raw = said.reason {
            let reason = BagDelivery.Reason(rawValue: raw)
            if reason?.isAboutHome == true, owner != nil, answer.modes.ineligibleReason == "guest_sign_in_required" {
                // Taken for nobody, who has no home: that is no word on theirs.
                preview = nil
                pricingFailed = "We couldn\u{2019}t check your account. Please try again."
                return false
            }
            let codes = [StorefrontRefusalCode.deliveryUnavailable.rawValue, StorefrontRefusalCode.shippingUnavailable.rawValue]
            let words = answer.warnings.first { codes.contains($0.code) }?.message
            cannotBring(.init(reason: reason, words: words, said: said, way: delivery.sentBy))
            return false
        }
        // A parcel has no time to choose.
        return isShipping || takeDeliveryTimes(said, answer.warnings)
    }

    private func takeDeliveryTimes(_ said: BagFulfillmentDTO, _ warnings: [StorefrontPreviewDTO.Warning]) -> Bool {
        let codes = warnings.compactMap { StorefrontRefusalCode(rawValue: $0.code) }
        let refused = codes.first { $0 == .slotFull || $0 == .slotUnavailable }
        if let refused { delivery.loseTime(saying: Self.timeWords(refused)) }
        delivery.offer(said.times)
        guard let soonest = delivery.times.first else {
            cannotBring(.init(reason: .noTime, said: said, way: .delivery))
            return false
        }
        guard delivery.time == nil, delivery.timeProblem == nil else { return true }
        delivery.pick(soonest, own: false)
        // Without a home nothing can be ordered yet, so the time is asked about together with it.
        guard delivery.address != nil else { return true }
        changed(after: .zero)
        return false
    }

    /// What was said of the bag follows the bag: over once it can go, another reason once that is the one.
    private func followBag() {
        guard let not = delivery.not, not.reason?.isAboutBag == true else { return }
        guard let now = delivery.way(not.way)?.reason else {
            delivery.not = nil
            return
        }
        if now != not.reason?.rawValue { delivery.not = .init(reason: .init(rawValue: now) ?? .closed, way: not.way) }
    }

    /// What is asked for or said where it is chosen, and not among the other refusals.
    func warningsBesideDelivery(_ warnings: [StorefrontPreviewDTO.Warning]) -> [StorefrontPreviewDTO.Warning] {
        guard isBringing else { return warnings }
        let own: [StorefrontRefusalCode] = [
            .addressNeeded, .deliveryTimeNeeded, .deliveryUnavailable, .shippingUnavailable, .slotFull, .slotUnavailable
        ]
        return warnings.filter { warning in !own.contains { $0.rawValue == warning.code } }
    }

    /// A refusal that is about the delivery itself: said where it is put right.
    func isRefusedDelivery(_ refusal: StorefrontFailure.Refusal) -> Bool {
        guard isBringing else { return false }
        switch refusal.known {
        case .deliveryUnavailable, .shippingUnavailable:
            let raw = refusal.details?.reason ?? BagDelivery.Reason.closed.rawValue
            let reason = BagDelivery.Reason(rawValue: raw)
            cannotBring(.init(reason: reason, words: refusal.message, said: preview?.fulfillment, way: delivery.sentBy))
        case .slotFull, .slotUnavailable:
            delivery.loseTime(saying: Self.timeWords(refusal.known), always: isPlacing)
            changed(after: .zero)
        case .validation:
            let ofAddress = ["address", "recipient", "street", "unit", "city", "state", "zip", "phone", "way_in"]
            guard let field = refusal.field, ofAddress.contains(field) else { return false }
            delivery.refuse(field, saying: refusal.message ?? "Check this and try again.")
            // What it comes to isn't known until that is right.
            preview = nil
            problem = nil
        default:
            return false
        }
        return true
    }
}
