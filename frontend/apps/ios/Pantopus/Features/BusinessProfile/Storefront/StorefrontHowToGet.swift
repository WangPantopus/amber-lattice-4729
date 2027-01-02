//
//  StorefrontHowToGet.swift
//  Pantopus
//
//  "How you can get it", in an item's sheet: where and when it can be picked up, how far ahead it has to be ordered, and until
//  when an order can be called off. All of it as the shop set it; what the shop doesn't say isn't here.
//

import SwiftUI

/// The shop an item's sheet is about.
struct StorefrontShop {
    let businessId: String
    let name: String
    let storefront: Storefront

    let pickup: String?

    func place(for item: StorefrontItem) -> Storefront.Place? {
        storefront.places.first { (pickup == nil || $0.id == pickup) && (item.soldAt?.contains($0.id) ?? true) }
    }

    init?(_ page: BusinessProfileContent, pickup: String? = nil) {
        guard let storefront = page.storefront else { return nil }
        businessId = page.businessId
        name = page.header.displayName
        self.storefront = storefront
        self.pickup = pickup
    }
}

@MainActor
struct StorefrontHowToGet: View {
    let item: StorefrontItem
    let shop: StorefrontShop
    /// "Today · Tue Dec 29, 10:00 AM – 11:00 AM": the first time that can still be had.
    @State private var next: String?
    @State private var hasRead = false
    /// The last moment to order that passed while this is open: its first time isn't said any more.
    @State private var passed: String?

    private var commerce: StorefrontCommerceDTO {
        shop.storefront.commerce
    }

    /// The location in the result, otherwise the first location that sells it.
    private var place: Storefront.Place? {
        shop.place(for: item)
    }

    private var prepMinutes: Int? {
        item.prepMinutes ?? commerce.defaultPrepMinutes
    }

    private var when: String {
        if shop.storefront.isPaused() { return shop.storefront.closedLine() ?? "Not taking orders right now." }
        // Its window stands above this.
        if item.batch != nil { return "You choose a time in that window when you order." }
        if let pickup = shop.pickup, shop.storefront.openNow[pickup] == nil {
            if let next { return "Next time: \(next)." }
            return "Pickup hours are unavailable. Check with the shop before you go."
        }
        let open = shop.pickup.flatMap { shop.storefront.openNow[$0] }
            .map { $0 && (commerce.prepaidAvailable || commerce.payAtPickupAvailable) } ?? commerce.openForOrdersNow
        let ready = open ? prepMinutes.map { "Ready in about \($0) min." } : nil
        let later: String? = if let next {
            open ? "Or choose a time, from \(next)." : "Next time: \(next)."
        } else if shop.storefront.takesSchedule, hasRead {
            "No pickup times are open in the next few days."
        } else {
            open || shop.storefront.takesSchedule ? nil : "Closed right now."
        }
        return [ready, later].compactMap(\.self).joined(separator: " ")
    }

    private var address: String? {
        guard let place else { return nil }
        guard shop.storefront.places.count > 1 else { return place.address }
        return [place.name, place.address].compactMap(\.self).joined(separator: ", ")
    }

    private var ahead: String {
        guard shop.storefront.takesSchedule, item.batch == nil, let minutes = commerce.leadMinutes else { return "Changed your mind?" }
        // A delivery has a notice of its own.
        return "To choose a \(delivery == nil ? "" : "pickup ")time, order at least \(Self.words(minutes)) before it"
    }

    private var cancel: String {
        commerce.acceptsAtOnce && !item.looksFirst
            ? "\(shop.name) accepts card orders right away, so you can't cancel after you pay."
            : "Cancel free until \(shop.name) accepts."
    }

    /// "Sat, Jan 2 · 11:00 AM–1:00 PM · Free from $50.00 · $15.00 smallest order". A first time that can't be ordered for any more
    /// isn't said.
    private func brought(_ delivery: ItemDeliveryDTO) -> String {
        delivery.words(saysTime: passed != delivery.next?.orderBy)
    }

    /// Nothing of a delivery while the shop takes no orders, or while this can't be had.
    private var delivery: ItemDeliveryDTO? {
        item.shownDelivery(isPaused: shop.storefront.isPaused())
    }

    /// The first time goes the moment it can't be ordered for any more.
    private func watchTheClock() async {
        guard let by = delivery?.next?.orderBy, let end = StorefrontTime.date(by) else { return }
        if end > Date() { try? await Task.sleep(for: .seconds(end.timeIntervalSinceNow + 0.2)) }
        if !Task.isCancelled { passed = by }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if item.stockUnsure {
                StorefrontNotice(icon: .info, text: "\(shop.name) counted this a while ago, so it may have run out since.")
                    .accessibilityIdentifier("storefront.item.unsure")
            }
            Text("How you can get it")
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                row(.store, "Pickup, free", [when, address])
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                if let delivery {
                    row(.truck, "Delivery, \(delivery.isFree ? "free" : delivery.feeText)", [brought(delivery)])
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                }
                if let shipping = item.shownShipping(isPaused: shop.storefront.isPaused()) {
                    row(.package, "Shipping, \(shipping.isFree ? "free" : shipping.feeText)", [shipping.text])
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                }
                row(.clock, ahead, [cancel])
            }
            .padding(.horizontal, Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            if let returns = item.returns {
                ReturnRuleCard(rule: returns, identifier: "storefront.item.returns")
                    .padding(.top, Spacing.s3)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storefront.item.howToGet")
        .task { await read() }
        .task(id: delivery?.next?.orderBy) { await watchTheClock() }
    }

    private func row(_ icon: PantopusIcon, _ title: String, _ lines: [String?]) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(icon, size: 18, color: Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                ForEach(lines.compactMap(\.self).filter { !$0.isEmpty }, id: \.self) { line in
                    Text(line)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
    }

    private func read() async {
        guard shop.storefront.takesSchedule, item.batch == nil else { return }
        guard let answer: PickupSlotsResponse = try? await StorefrontAPI.send(
            StorefrontEndpoints.pickupSlots(businessId: shop.businessId, locationId: place?.id, prepMinutes: prepMinutes), api: .shared
        ) else { return }
        hasRead = true
        let day = answer.days.first { $0.slots.contains(where: \.available) }
        guard let day, let slot = day.slots.first(where: \.available) else { return }
        let zone = StorefrontTime.otherZoneName(answer.timezone).map { " (\($0))" } ?? ""
        next = "\(day.label), \(slot.label)\(zone)"
    }

    /// "1 hour", "90 min", "24 hours", "2 days".
    static func words(_ minutes: Int) -> String {
        if minutes % 60 != 0 { return "\(minutes) min" }
        if minutes > 1440, minutes % 1440 == 0 { return "\(minutes / 1440) days" }
        return minutes == 60 ? "1 hour" : "\(minutes / 60) hours"
    }
}
