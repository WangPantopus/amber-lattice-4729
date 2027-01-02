//
//  StorefrontCheckoutSheet+Delivery.swift
//  Pantopus
//
//  "How you get it" in the bag, at a shop that brings or ships orders: pickup, delivery or shipping, each with what this very bag
//  costs that way, and why it can't go that way, with a way on. At any other shop none of it shows.
//

import SwiftUI

extension StorefrontCheckoutSheet {
    static let deliveryId = "checkout.delivery"

    @ViewBuilder var howYouGetIt: some View {
        if !model.delivery.ways.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                title("How you get it")
                WaysSwitch(delivery: model.delivery) { model.get(by: $0) }
                    .disabled(model.isPlacing)
                if model.isBringing, let said = model.preview?.fulfillment { freeDelivery(said) }
            }
        }
        if let not = model.delivery.not, !model.isBringing {
            WhyNotDelivered(model: model, not: not) { leave in
                model.bringNextTime()
                // The bag waits on the phone while they do.
                close()
                if leave { openHomes() }
            }
            .id(Self.deliveryId)
        }
    }

    /// Adding a home, or My homes, where one that isn't confirmed yet stands.
    private func openHomes() {
        if let rootTabs { rootTabs.openHomeToVerify() } else { DeepLinkRouter.shared.handle(path: "/place") }
    }

    /// What is missing until delivery or shipping costs nothing, or that it does. Nothing where the shop never does it for free.
    @ViewBuilder
    private func freeDelivery(_ said: BagFulfillmentDTO) -> some View {
        let what = said.way == .shipping ? "shipping" : "delivery"
        if let from = said.freeFromCents, let left = said.remainingCents {
            if left == 0, said.isFree {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.checkCircle, size: 16, color: Theme.Color.success)
                        .accessibilityHidden(true)
                    Text("Free \(what): your items are \(BusinessMoneyFormat.money(from)) or more")
                        .foregroundStyle(Theme.Color.success)
                }
                .scaledFont(13, weight: .semibold)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("checkout.delivery.free")
            } else if left > 0, let text = said.remainingText {
                Text("\(text) more and \(what) is free")
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("checkout.delivery.free")
            }
        }
    }

    /// Where it goes and when, or that it is being looked up.
    @ViewBuilder var broughtTo: some View {
        if model.delivery.homesFailed, model.delivery.homes == nil {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                StorefrontNotice(icon: .wifiOff, text: "We couldn\u{2019}t load your homes.", tone: .error)
                GhostButton(title: "Try again") { model.readHomes() }
                    .accessibilityIdentifier("checkout.delivery.homes.retry")
            }
        } else if model.delivery.homes?.isEmpty == false {
            card { BagDeliverTo(model: model) { picksDelivery = true } }
                .disabled(model.isPlacing)
                .id(Self.deliveryId)
        } else if model.pricingFailed != nil {
            // Nothing is known of this shop yet, and why is said below.
            GhostButton(title: "Pick it up instead") { model.pickItUp() }
                .accessibilityIdentifier("checkout.delivery.pickup")
        } else {
            Shimmer(height: 150, cornerRadius: Radii.lg)
                .accessibilityLabel("Looking whether it can be \(model.isShipping ? "shipped" : "delivered")")
        }
    }
}

// MARK: - What the total and the button say of it

extension StorefrontCheckoutSheet {
    /// What bringing or shipping it costs, and each big item's own charge, which stays also when shipping is free.
    @ViewBuilder
    func feeLines(_ preview: StorefrontPreviewDTO) -> some View {
        if let fulfillment = preview.fulfillment, let fee = fulfillment.feeText {
            amount(fulfillment.way == .shipping ? "Shipping" : "Delivery", fee)
            ForEach(fulfillment.bigItems, id: \.self) { big in amount("Big item: \(big.name)", big.chargeText) }
        }
    }

    /// What the coupon that stays saved doesn't go with.
    var couponNotFor: String {
        if model.isShipping { return "shipping yet" }
        return model.isBringing ? "a delivery yet" : "this pickup time"
    }

    /// The home is chosen, and the time for it is the next step. A parcel has none.
    var asksDeliveryTime: Bool {
        model.isBringing && !model.isShipping && model.delivery.address != nil && !model.delivery.isTyping
            && model.delivery.time == nil && !model.delivery.times.isEmpty && model.linesNotHere.isEmpty && !model.hasMarkedLine
    }

    /// What is still to be said of a bag that goes to their home.
    var deliveryTitle: String? {
        let delivery = model.delivery
        if delivery.refused != nil { return "Fix what\u{2019}s marked above to go on" }
        if delivery.isTyping { return "Finish who it\u{2019}s for to go on" }
        if delivery.address == nil { return "Choose where it goes" }
        return !model.isShipping && delivery.time == nil ? "Choose a delivery time" : nil
    }
}

/// Pickup, delivery or shipping, side by side; one under the other at the largest text sizes.
private struct WaysSwitch: View {
    let delivery: BagDelivery
    let onWay: @MainActor (FulfillmentWay) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 3)) : AnyLayout(HStackLayout(spacing: 3))
        layout {
            ForEach(FulfillmentWay.allCases, id: \.self) { way in
                if let option = delivery.way(way) { button(way, option) }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("How you get it")
        .accessibilityIdentifier("checkout.how")
    }

    private func button(_ way: FulfillmentWay, _ option: FulfillmentOptionDTO) -> some View {
        let isChosen = way == (delivery.isOn ? delivery.sentBy : .pickup)
        return Button { onWay(way) } label: {
            VStack(spacing: 1) {
                Text(Self.name(way))
                    .scaledFont(14, weight: .bold)
                Text(under(way, option))
                    .scaledFont(12.5)
                    .monospacedDigit()
            }
            .multilineTextAlignment(.center)
            .foregroundStyle(isChosen ? Theme.Color.appText : Theme.Color.appTextSecondary)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s1)
            .frame(maxWidth: .infinity, minHeight: 50, maxHeight: .infinity)
            .background(
                isChosen ? Theme.Color.appSurface : Color.clear,
                in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            )
            .shadow(color: .black.opacity(isChosen ? 0.08 : 0), radius: 2, y: 1)
            .pointerHighlight(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("checkout.how.\(way.rawValue)")
    }

    private static func name(_ way: FulfillmentWay) -> String {
        switch way {
        case .pickup: "Pickup"
        case .delivery: "Delivery"
        case .shipping: "Shipping"
        }
    }

    /// What it comes to that way, or in two words why not.
    private func under(_ way: FulfillmentWay, _ option: FulfillmentOptionDTO) -> String {
        guard let reason = option.reason ?? said(of: way) else {
            return option.taxKnown ? option.totalText : "\(option.totalText) + tax"
        }
        return switch BagDelivery.Reason(rawValue: reason) {
        case .belowMinimum: option.minOrderCents.map { "From \(Self.plain($0))" } ?? "Order more"
        case .notDeliverable, .notPickup, .notShippable: "Not for all of this"
        case .tooFar: "Too far"
        case .otherState: "Not to that state"
        case .distanceUnknown, .taxUndecided, .stateUnknown: "Not to that home"
        case .noTime: "No time left"
        default: "Not right now"
        }
    }

    /// What was said of their home, or of the times, for the way it was said of, while the bag is for pickup.
    private func said(of way: FulfillmentWay) -> String? {
        guard !delivery.isOn, let not = delivery.not, not.way == way,
              let reason = not.reason, reason.isAboutHome || reason == .noTime else { return nil }
        return reason.rawValue
    }

    private static func plain(_ cents: Int) -> String {
        let text = BusinessMoneyFormat.money(cents)
        return text.hasSuffix(".00") ? String(text.dropLast(3)) : text
    }
}

/// Why this bag isn't brought or shipped, and at least one way on.
private struct WhyNotDelivered: View {
    let model: StorefrontCheckoutModel
    let not: BagDelivery.Not
    /// Closes the bag, which opens for a delivery the next time: to their homes, or back to the menu.
    let onLeave: @MainActor (_ toHomes: Bool) -> Void

    var body: some View {
        let words = words
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 3) {
                Text(words.title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                if let line = words.line {
                    Text(line)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            VStack(spacing: Spacing.s2) {
                wayOn
                deliveredInstead
                row("Pick it up", end: model.delivery.way(.pickup)?.totalText, isFirst: false, id: "pickup") { model.pickItUp() }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .disabled(model.isPlacing)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("checkout.delivery.not")
        .onAppear(perform: say)
        .onChange(of: words.title) { say() }
    }

    private func say() {
        AccessibilityNotification.Announcement([words.title, words.line].compactMap(\.self).joined(separator: ". ")).post()
    }

    @ViewBuilder private var wayOn: some View {
        let blocked = model.linesNotBrought
        switch not.reason {
        case .belowMinimum:
            row("Add something small", id: "more") { onLeave(false) }
        case .tooFar, .distanceUnknown, .taxUndecided, .otherState, .stateUnknown:
            if (model.delivery.homes?.count ?? 0) > 1 {
                row("Choose another home", id: "home") { model.get(by: not.way) }
            }
        case .notDeliverable where !blocked.isEmpty && !isAllBlocked, .notShippable where !blocked.isEmpty && !isAllBlocked:
            let rest = not.way == .shipping ? "shipped" : "delivered"
            row("Take \(blocked.count == 1 ? blocked[0].name : "these") out and get the rest \(rest)", id: "takeOut") {
                model.takeOutNotBrought()
            }
        case .needsHome:
            row(model.delivery.hasWaitingHome ? "See how it stands" : "Add your home", id: "addHome") { onLeave(true) }
        default:
            EmptyView()
        }
    }

    /// Of one that can't be shipped, where the shop can bring this very bag.
    @ViewBuilder private var deliveredInstead: some View {
        if not.way == .shipping, not.reason != .needsHome, let option = model.delivery.way(.delivery), option.reason == nil {
            row("Get it delivered", end: option.totalText, id: "deliver") { model.get(by: .delivery) }
        }
    }

    private var isAllBlocked: Bool {
        model.linesNotBrought.count == model.bag?.lines.count
    }

    private var words: (title: String, line: String?) {
        let shop = model.businessName
        let option = model.delivery.way(.delivery)
        let ships = not.way == .shipping
        switch not.reason {
        case .belowMinimum:
            let left = option?.toMinimumCents ?? not.said?.toMinimumCents ?? 0
            let least = option?.minOrderCents ?? not.said?.minOrderCents
            return (
                left > 0 ? "\(BusinessMoneyFormat.money(left)) more and \(shop) can deliver" : "A little more and \(shop) can deliver",
                least.map { "Their smallest delivery is \(BusinessMoneyFormat.money($0)), counted before coupons." }
            )
        case .notDeliverable where isAllBlocked:
            return ("\(shop) doesn\u{2019}t bring this", "You can pick it up.")
        case .notDeliverable:
            let names = model.linesNotBrought.map(\.name)
            return (
                "\(shop) doesn\u{2019}t bring everything in your bag",
                names.isEmpty ? nil : "Only for pickup: \(names.joined(separator: ", "))."
            )
        case .tooFar:
            return (
                "This home is too far for delivery",
                not.said?.maxMiles.map { "\(shop) delivers up to \($0) \($0 == 1 ? "mile" : "miles")." }
            )
        case .distanceUnknown:
            return ("We can\u{2019}t tell whether \(shop) delivers to this home", nil)
        case .taxUndecided:
            return ("We can\u{2019}t \(ships ? "ship" : "deliver") to this home yet", "We don\u{2019}t know the sales tax for it.")
        case .notShippable where isAllBlocked:
            return ("\(shop) doesn\u{2019}t ship this", nil)
        case .notShippable:
            let names = model.linesNotBrought.map(\.name)
            return (
                "\(shop) doesn\u{2019}t ship everything in your bag",
                names.isEmpty ? nil : "Can\u{2019}t be shipped: \(names.joined(separator: ", "))."
            )
        case .otherState:
            return ("\(shop) ships only within its own state", nil)
        case .stateUnknown:
            return ("We can\u{2019}t tell whether \(shop) ships to this home", nil)
        case .needsHome:
            return (
                "\(shop) \(ships ? "ships" : "brings") orders to a home you\u{2019}ve added in Pantopus",
                model.delivery.hasWaitingHome ? "Your home isn\u{2019}t confirmed yet. You can choose it once it is."
                    : "Add yours, then come back to this bag."
            )
        case .noTime:
            return ("\(shop) has no delivery time left", "They bring orders on set days.")
        case .closed:
            return ("\(shop) isn\u{2019}t \(ships ? "shipping" : "delivering") right now", "Your bag is as you left it.")
        case .notPickup, nil:
            return (not.words ?? "\(shop) can\u{2019}t \(ships ? "ship" : "deliver") this", nil)
        }
    }

    private func row(
        _ title: String,
        end: String? = nil,
        isFirst: Bool = true,
        id: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Text(title)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                if let end { Text(end).monospacedDigit().wholePrice() }
                Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .scaledFont(14, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 46)
            .background(
                isFirst ? Theme.Color.businessBg : Theme.Color.appSurface,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(isFirst ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerCardHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("checkout.delivery.not.\(id)")
    }
}
