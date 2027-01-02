//
//  BusinessOrderShipping.swift
//  Pantopus
//
//  On the shop's ticket, an order it ships by a carrier (as `ShippingSteps.tsx` on the web): where it is and its number, where it goes on
//  a tap, and what to do next. Only the customer, or Pantopus's staff, says that it arrived. As for one the shop brings, a step names what
//  the ticket showed.
//

import SwiftUI

/// That it is sent by a carrier, where it is now, and what isn't in it.
@MainActor
struct BusinessOrderShippingAbout: View {
    let order: BusinessOrderDTO
    let shipping: OrderShippingDTO
    @Environment(\.openURL) private var openURL

    private var isEnded: Bool {
        !order.status.isOpen && order.status != .completed
    }

    private var isLate: Bool {
        shipping.isLate && !shipping.isCalledOff && order.status.isOpen
    }

    private var warns: Bool {
        shipping.isCalledOff || shipping.isAddressChanged || isLate || ((shipping.state == .back || shipping.state == .lost) && order.status
            .isOpen)
    }

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.package, size: 18, color: warns ? Theme.Color.warningStrong : Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Shipping")
                    .scaledFont(15, weight: .bold)
                words(said)
                if let number = shipping.trackingNumber { tracking(number) }
                if shipping.waitsForBuyer {
                    words("Your customer is asked whether it arrived. You\u{2019}re paid 48 hours after they say yes.")
                }
                if isLate { words("It should have left by now.", strong: true) }
                if shipping.isAddressChanged {
                    words("Your customer changed the address. Look before you ship it.", strong: true)
                }
                ForEach(Array(shipping.leftOut.enumerated()), id: \.offset) { _, entry in
                    words("Not in it: \(entry.words)" + (entry.text.map { " \u{00B7} \($0)" } ?? ""))
                }
            }
            .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(
            warns ? Theme.Color.warningBg : Theme.Color.businessBg,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .accessibilityElement(children: .contain)
        // What a colleague did is read out as it comes.
        .onChange(of: said) { _, now in AccessibilityNotification.Announcement("\(order.orderNumber): \(now)").post() }
        .accessibilityIdentifier("businessOrders.shipping")
    }

    private func words(_ text: String, strong: Bool = false) -> some View {
        Text(verbatim: text)
            .scaledFont(14, weight: strong ? .semibold : .regular)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// The number, which opens the carrier's page for it where there is one.
    @ViewBuilder private func tracking(_ number: String) -> some View {
        if let link = shipping.trackingLink {
            Button { openURL(link) } label: {
                Text(verbatim: number)
                    .scaledFont(14, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.business)
                    .multilineTextAlignment(.leading)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Tracking number \(number)")
            .accessibilityHint("Opens the carrier\u{2019}s page in your browser")
            .accessibilityIdentifier("businessOrders.shipping.tracking")
        } else {
            words(number)
                .textSelection(.enabled)
                .accessibilityIdentifier("businessOrders.shipping.tracking")
        }
    }

    private func on(_ iso: String?) -> String {
        let zone = order.pickupTimezone.flatMap(TimeZone.init(identifier:))
        return OrderShippingWords.day(iso, in: zone).map { " \($0)" } ?? ""
    }

    private var said: String {
        if isEnded { return "This order isn\u{2019}t shipped." }
        if order.status == .completed { return "Arrived\(on(shipping.deliveredAt)). Your money follows 48 hours after that." }
        if shipping.isCalledOff {
            return "This order is being cancelled. " +
                (shipping.isOnItsWay ? "It\u{2019}s with the carrier: ask them to send it back." : "Don\u{2019}t ship it.")
        }
        switch shipping.state {
        case .out:
            let named = shipping.carrier == ShippingCarrier.other.rawValue ? nil : shipping.carrierName
            return "Shipped\(on(shipping.shippedAt))\(named.map { " with \($0)" } ?? "")."
        case .back: return "\(shipping.whyText ?? "It came back"). Ship it again, or cancel the order."
        case .lost: return "It was lost on the way. Ship it again, or cancel the order."
        case .other: return order.statusText ?? "You ship this one."
        case .here, .done:
            let leaves = order.status == .placed ? nil : shipping.leavesByText
            return leaves.map { "\($0)." } ?? "You ship this one."
        }
    }
}

/// Where it goes, and what to do next.
@MainActor
struct BusinessOrderShippingSteps: View {
    let order: BusinessOrderDTO
    let shipping: OrderShippingDTO
    let isBusy: Bool
    let actions: BusinessOrderDeliveryActions
    let onPacked: @MainActor () -> Void

    /// What is being asked, and at which step of the order: the answer is for that one.
    private struct Asked: Equatable {
        enum Question {
            case said, lost
        }

        let question: Question
        let rev: Int
    }

    @State private var asked: Asked?

    private var number: String {
        order.orderNumber
    }

    private var customer: String {
        order.customer.firstName
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if shipping.hasAddress {
                BusinessOrderAddress(
                    state: actions.address,
                    isShipping: true,
                    onShow: actions.onShowAddress,
                    onHide: actions.onHideAddress
                )
            }
            next
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s4) { links }
                VStack(alignment: .leading, spacing: Spacing.s0) { links }
            }
        }
        .onChange(of: shipping.rev) { _, _ in
            guard asked != nil else { return }
            asked = nil
            actions.onMoved()
        }
    }

    @ViewBuilder private var next: some View {
        if order.allows(.ready), !order.isHeldForLater {
            button("Packed", id: "packed", isMain: false) { onPacked() }
        }
        if order.allows(.shippingShip) {
            let again = shipping.state == .back || shipping.state == .lost
            button(again ? "Ship it again" : "Mark as shipped", id: "ship", isMain: true) { actions.onSheet(.ship(order)) }
        }
        if order.allows(.shippingSaid) {
            button("The carrier says it was delivered", id: "said", isMain: true) { ask(.said) }
                .dialogsOpenHere { $0.modifier(saidQuestion) }
        }
        if order.allows(.shippingNumber), shipping.trackingNumber == nil {
            button("Add the tracking number", id: "number", isMain: true) { actions.onSheet(.trackingNumber(order)) }
        }
    }

    @ViewBuilder private var links: some View {
        if order.allows(.shippingNumber), shipping.trackingNumber != nil {
            link("Change the tracking number", id: "number") { actions.onSheet(.trackingNumber(order)) }
        }
        if order.allows(.shippingBack) {
            if shipping.isCalledOff {
                link("It\u{2019}s back at the shop", id: "back") {
                    actions.onShippingStep(.init(step: .back, seen: shipping.rev, why: .other))
                }
            } else {
                link("It came back", id: "back") { actions.onSheet(.cameBack(order)) }
            }
        }
        if order.allows(.shippingLost) {
            link("It was lost", id: "lost") { ask(.lost) }
                .dialogsOpenHere { $0.modifier(lostQuestion) }
        }
        if order.allows(.deliveryLeaveOut), order.items.contains(where: { order.core.left(of: $0) > 0 }) {
            link("Something isn\u{2019}t in it", id: "missing") { actions.onMissing() }
        }
    }

    // MARK: - Questions

    private func ask(_ question: Asked.Question) {
        asked = Asked(question: question, rev: shipping.rev)
    }

    private func isAsking(_ question: Asked.Question) -> Binding<Bool> {
        Binding(get: { asked?.question == question }, set: { if !$0, asked?.question == question { asked = nil } })
    }

    private var saidQuestion: some ViewModifier {
        DeliveryQuestion(
            title: "Does the carrier say \(number) was delivered?",
            message: "\(customer) is asked whether it arrived. You\u{2019}re paid 48 hours after they say yes.",
            isAsked: isAsking(.said),
            asked: asked?.rev
        ) { rev in
            Button("Yes, ask them") { actions.onShippingStep(.init(step: .said, seen: rev)) }
                .accessibilityIdentifier("businessOrders.shipping.said.yes")
        }
    }

    private var lostQuestion: some ViewModifier {
        DeliveryQuestion(
            title: "Was \(number) lost?",
            message: "\(customer) is told. Then you can ship it again, or cancel it and give the money back.",
            isAsked: isAsking(.lost),
            asked: asked?.rev
        ) { rev in
            Button("Yes, it was lost", role: .destructive) { actions.onShippingStep(.init(step: .lost, seen: rev)) }
                .accessibilityIdentifier("businessOrders.shipping.lost.yes")
        }
    }

    // MARK: - Buttons

    private func button(_ title: String, id: String, isMain: Bool, action: @escaping () -> Void) -> some View {
        BusinessStepButton(title: title, identifier: "businessOrders.shipping.\(id)", isMain: isMain, isBusy: isBusy, action: action)
    }

    private func link(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        BusinessStepLink(title: title, identifier: "businessOrders.shipping.\(id)", action: action)
    }
}
