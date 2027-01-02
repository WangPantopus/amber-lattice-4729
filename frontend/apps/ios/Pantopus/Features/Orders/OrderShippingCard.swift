//
//  OrderShippingCard.swift
//  Pantopus
//
//  An order the shop ships, on its buyer's page (as `ShippingCard.tsx` on the web): who carries it, its number and the carrier's
//  own page for it, and whether it arrived. Where it goes stands in the same card as for one the shop brings.
//

import SwiftUI
import UIKit

@MainActor
struct OrderShippingCard: View {
    let order: StorefrontOrderDTO
    let shipping: OrderShippingDTO
    let model: OrderTrackerModel
    @State private var asksArrived = false
    @Environment(\.openURL) private var openURL

    /// It is with the carrier, or was: there is a number to show, or to say that there is none.
    private var isShown: Bool {
        shipping.shippedAt != nil && ![.declined, .expired, .cancelled].contains(order.status)
    }

    /// "USPS"; nil for another carrier, which is never named.
    private var known: String? {
        shipping.carrier == ShippingCarrier.other.rawValue ? nil : shipping.carrierName
    }

    var body: some View {
        if isShown || shipping.canConfirm {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if isShown { parcel }
                if shipping.canConfirm {
                    if isShown { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
                    arrived
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("orderTracker.shipping")
        }
    }

    @ViewBuilder private var parcel: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.package, size: 18, color: Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: known.map { "\($0) tracking number" } ?? "Tracking number")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let number = shipping.trackingNumber {
                    Text(verbatim: number)
                        .scaledFont(15, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("orderTracker.shipping.number")
                } else {
                    Text("\(order.business.name) didn\u{2019}t add one. Ask them if it takes too long.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityIdentifier("orderTracker.shipping.noNumber")
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        if let number = shipping.trackingNumber {
            if let link = shipping.trackingLink {
                GhostButton(title: known.map { "Track on \($0)" } ?? "Track it") { openURL(link) }
                    .accessibilityHint("Opens in your browser")
                    .accessibilityIdentifier("orderTracker.shipping.track")
            }
            GhostButton(title: "Copy number") {
                UIPasteboard.general.string = number
                model.numberCopied()
            }
            .accessibilityIdentifier("orderTracker.shipping.copy")
        }
    }

    private var arrived: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Did it arrive?")
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            PantopusButton(title: "Yes, it arrived", kind: .business, isLoading: model.isSayingArrived) { asksArrived = true }
                .confirmationDialog("Did everything arrive?", isPresented: $asksArrived, titleVisibility: .visible) {
                    Button("Yes, it arrived") { Task { await model.sayArrived() } }
                    Button("Not yet", role: .cancel) {}
                } message: {
                    Text("\(order.business.name) is paid 48 hours after this.")
                }
                .accessibilityIdentifier("orderTracker.shipping.arrived")
            // The order's own "Was something wrong?" choices.
            if let help = order.help, help.isChoosing, !help.reasons.isEmpty {
                GhostButton(title: "It didn\u{2019}t arrive") { model.help.open(help) }
                    .accessibilityIdentifier("orderTracker.shipping.missing")
            }
        }
        .disabled(model.isSayingArrived)
    }
}

// MARK: - Words

/// Where an order that is shipped stands, in its buyer's words. The server's own where it has them.
enum OrderShippingWords {
    static func headline(_ order: StorefrontOrderDTO, _ shipping: OrderShippingDTO) -> String? {
        switch order.status {
        case .accepted, .preparing, .ready, .completed:
            order.statusText.flatMap { $0.isEmpty ? nil : $0 } ?? short(order.status, shipping)
        default: nil
        }
    }

    /// For an answer without words of its own.
    private static func short(_ status: StorefrontOrderStatus, _ shipping: OrderShippingDTO) -> String {
        if status == .completed { return "Delivered" }
        return switch shipping.state {
        case .out: "Shipped"
        case .back: "Came back to the shop"
        case .lost: "Lost on the way"
        case .done: "Delivered"
        case .here: "Accepted"
        case .other: "In progress"
        }
    }

    /// The line under it. When it arrives isn't known, and isn't said. What there is to know besides (`shipping.line`) stands
    /// apart, in a box of its own.
    static func detail(_ order: StorefrontOrderDTO, _ shipping: OrderShippingDTO) -> String? {
        if shipping.isCalledOff { return nil }
        if order.status == .completed { return day(shipping.deliveredAt).map { "It arrived \($0)." } }
        switch shipping.state {
        case .out:
            let left = "\(order.business.name) shipped it\(day(shipping.shippedAt).map { " \($0)" } ?? "")."
            let named = shipping.carrier == ShippingCarrier.other.rawValue ? nil : shipping.carrierName
            return [left, named.map { "\($0) has it." }].compactMap(\.self).joined(separator: " ")
        case .here where shipping.line == nil:
            let leaves = shipping.leavesByText.map { "\($0)." }
            return [leaves, "You\u{2019}ll hear when it ships."].compactMap(\.self).joined(separator: " ")
        default:
            return nil
        }
    }

    /// "Tue, Jan 5", on the shop's clock for the shop and this phone's for its buyer.
    static func day(_ iso: String?, in zone: TimeZone? = nil) -> String? {
        var style = Date.FormatStyle.dateTime.weekday(.abbreviated).month(.abbreviated).day()
        if let zone { style.timeZone = zone }
        return StorefrontTime.date(iso).map { $0.formatted(style) }
    }

    /// Which of Sent, Accepted, Shipped, Delivered it is at; one that was lost is still with the carrier, as far as anybody
    /// knows. Nil where it goes no way that these steps draw.
    static func step(_ status: StorefrontOrderStatus, _ shipping: OrderShippingDTO) -> Int? {
        guard !shipping.isCalledOff else { return nil }
        return switch status {
        case .pendingPayment, .placed, .other: 0
        case .accepted, .preparing: 1
        case .ready: shipping.isOnItsWay ? 2 : 1
        case .completed: 3
        case .declined, .cancelled, .expired, .noShow: nil
        }
    }
}
