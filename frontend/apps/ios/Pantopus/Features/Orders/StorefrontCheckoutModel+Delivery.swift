//
//  StorefrontCheckoutModel+Delivery.swift
//  Pantopus
//
//  Picked up, or brought by the shop. The server says with every price whether this bag can be brought, to that home and when; where it
//  can't, the bag is for pickup again and says why, with a way on. A shop that brings nothing says nothing of it, and nothing shows.
//

import Foundation

extension StorefrontCheckoutModel {
    var isBringing: Bool {
        delivery.isOn
    }

    /// Nothing is missing for a bag that is brought: where to, when, and its tax. And what is on screen was priced for the way it goes.
    func isReadyToBring(_ preview: StorefrontPreviewDTO) -> Bool {
        guard isBringing else { return preview.fulfillment == nil }
        return delivery.address != nil && !delivery.isTyping && delivery.refused == nil && delivery.time != nil
            && preview.fulfillment?.taxKnown == true
    }

    // MARK: - Choosing

    func get(by way: FulfillmentWay) {
        guard !isPlacing else { return }
        guard way == .delivery else { return bring(false) }
        // What stands in the way of this very bag is known already: said at once, and the bag stays as it is. A home that didn't do is
        // no such thing: another one is theirs to choose.
        let known = delivery.way(.delivery)?.reason.map { BagDelivery.Reason(rawValue: $0) ?? .closed }
        if let known, !known.isAboutHome {
            cannotBring(.init(reason: known))
        } else if delivery.homes?.isEmpty == true {
            cannotBring(.init(reason: .needsHome))
        } else {
            bring(true)
        }
    }

    private func bring(_ on: Bool) {
        delivery.not = nil
        let isAnother = delivery.isOn != on
        delivery.isOn = on
        bags.setDelivers(on, another: isAnother, businessId: businessId)
        if on { readHomes() } else { backToPickupTime() }
        if isAnother { changed(after: .zero) }
    }

    /// It can't be brought after all: the bag is for pickup, and says why.
    func cannotBring(_ not: BagDelivery.Not) {
        let wasOn = delivery.isOn
        delivery.not = not
        delivery.isOn = false
        // Adding a home brings them back to a delivery.
        bags.setDelivers(not.reason == .needsHome, another: wasOn, businessId: businessId)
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
        bring(false)
    }

    /// "Add something small", or a home first: opened again, the bag is to be brought.
    func bringNextTime() {
        bags.setDelivers(true, businessId: businessId)
    }

    /// What the shop doesn't bring goes, and the rest is brought.
    func takeOutNotBrought() {
        for line in linesNotBrought {
            bags.setQuantity(0, of: line.id, businessId: businessId)
        }
        bring(true)
    }

    var linesNotBrought: [StorefrontBagLine] {
        let ids = delivery.way(.delivery)?.blockedItemIds ?? delivery.not?.said?.blockedItemIds ?? []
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
            if isBringing { cannotBring(.init(reason: .needsHome)) }
        } else if delivery.not?.reason == .needsHome {
            bring(true)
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
            cannotBring(.init(reason: .needsHome))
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
            let words = answer.warnings.first { $0.code == StorefrontRefusalCode.deliveryUnavailable.rawValue }?.message
            cannotBring(.init(reason: reason, words: words, said: said))
            return false
        }
        return takeDeliveryTimes(said, answer.warnings)
    }

    private func takeDeliveryTimes(_ said: BagFulfillmentDTO, _ warnings: [StorefrontPreviewDTO.Warning]) -> Bool {
        let codes = warnings.compactMap { StorefrontRefusalCode(rawValue: $0.code) }
        let refused = codes.first { $0 == .slotFull || $0 == .slotUnavailable }
        if let refused { delivery.loseTime(saying: Self.timeWords(refused)) }
        delivery.offer(said.times)
        guard let soonest = delivery.times.first else {
            cannotBring(.init(reason: .noTime, said: said))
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
        guard let now = delivery.way(.delivery)?.reason else {
            delivery.not = nil
            return
        }
        if now != not.reason?.rawValue { delivery.not = .init(reason: .init(rawValue: now) ?? .closed) }
    }

    /// What is asked for or said where it is chosen, and not among the other refusals.
    func warningsBesideDelivery(_ warnings: [StorefrontPreviewDTO.Warning]) -> [StorefrontPreviewDTO.Warning] {
        guard isBringing else { return warnings }
        let own: [StorefrontRefusalCode] = [.addressNeeded, .deliveryTimeNeeded, .deliveryUnavailable, .slotFull, .slotUnavailable]
        return warnings.filter { warning in !own.contains { $0.rawValue == warning.code } }
    }

    /// A refusal that is about the delivery itself: said where it is put right.
    func isRefusedDelivery(_ refusal: StorefrontFailure.Refusal) -> Bool {
        guard isBringing else { return false }
        switch refusal.known {
        case .deliveryUnavailable:
            let raw = refusal.details?.reason ?? BagDelivery.Reason.closed.rawValue
            cannotBring(.init(reason: .init(rawValue: raw), words: refusal.message, said: preview?.fulfillment))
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
