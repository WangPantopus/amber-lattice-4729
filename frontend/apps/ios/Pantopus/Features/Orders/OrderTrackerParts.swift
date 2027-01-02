//
//  OrderTrackerParts.swift
//  Pantopus
//
//  The parts of an order the buyer's screens and the business's share (Wave D): its steps, where its money stands, and
//  the receipt.
//

import SwiftUI

/// Sent, Accepted, Ready, Picked up; for one the shop brings On its way and Delivered, and for one it ships Shipped and Delivered:
/// the steps behind it filled, the one it is on lit.
@MainActor
struct OrderSteps: View {
    let status: StorefrontOrderStatus
    var delivery: OrderDeliveryDTO?
    var shipping: OrderShippingDTO?

    private var names: [String] {
        if shipping != nil { return ["Sent", "Accepted", "Shipped", "Delivered"] }
        return delivery == nil ? ["Sent", "Accepted", "Ready", "Picked up"] : ["Sent", "Accepted", "On its way", "Delivered"]
    }

    /// Which step it is on; nil when it went no further.
    private var step: Int? {
        if let delivery { return OrderDeliveryWords.step(status, delivery) }
        if let shipping { return OrderShippingWords.step(status, shipping) }
        return switch status {
        case .pendingPayment, .placed, .other: 0
        case .accepted, .preparing: 1
        case .ready: 2
        case .completed: 3
        case .declined, .cancelled, .expired, .noShow: nil
        }
    }

    var body: some View {
        if let step {
            HStack(alignment: .top, spacing: Spacing.s2) {
                ForEach(Array(names.enumerated()), id: \.offset) { index, name in
                    VStack(spacing: 5) {
                        Capsule()
                            .fill(fill(index, step: step))
                            .frame(height: 6)
                        Text(name)
                            .scaledFont(12, weight: index == step ? .bold : .medium)
                            .foregroundStyle(index <= step ? Theme.Color.appText : Theme.Color.appTextMuted)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            // Four names side by side: any larger and "Accepted" breaks in the middle of the word.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .animation(.easeInOut(duration: 0.3), value: step)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Step \(step + 1) of 4: \(names[step])")
            .accessibilityIdentifier("orderTracker.steps")
        }
    }

    private func fill(_ index: Int, step: Int) -> Color {
        if index < step || step == 3 { return Theme.Color.successSolid }
        return index == step ? Theme.Color.businessSolid : Theme.Color.appSurfaceSunken
    }
}

extension StorefrontOrderCore {
    /// "$1.75 of $6.25"; nil unless a part was refunded, and where this copy of the order doesn't say how much.
    var partlyRefunded: String? {
        guard paymentState == .partiallyRefunded, refundedCents > 0 else { return nil }
        return "\(BusinessMoneyFormat.money(refundedCents)) of \(totalText)"
    }
}

/// Where an order's money stands, in the server's words.
@MainActor
struct StorefrontPaymentChip: View {
    let order: StorefrontOrderCore
    /// The amount after the words, for the business's ticket ("Paid · $24.50"). What was refunded in part is said to both
    /// sides: the whole amount never stands alone beside "refunded".
    var showsTotal = false
    /// The buyer's bank sent a refund back: how it stands is no success, whatever the payment itself is.
    var isRefundBack = false

    var body: some View {
        StatusChip(text, variant: variant)
    }

    private var text: String {
        if let refunded = order.partlyRefunded { return "\(words) \u{00B7} \(refunded)" }
        // Staff who don't see refunds aren't told how much.
        guard showsTotal, order.paymentState != .partiallyRefunded else { return words }
        return "\(words) \u{00B7} \(order.totalText)"
    }

    private var words: String {
        if let text = order.paymentStateText, !text.isEmpty { return text }
        switch order.paymentState {
        case .unpaid: return "Not paid yet"
        case .authorized: return "Card authorized"
        case .paid: return "Paid"
        case .partiallyRefunded: return "Partly refunded"
        case .refunded: return "Refunded"
        case .released: return "Not charged"
        case .releasing: return "Card hold being released"
        case .dueAtPickup: return "Pay at pickup"
        case .collectedAtPickup: return "Paid at pickup"
        case .notCollected: return "Not paid"
        case .other: return order.paymentMode == .prepaid ? "By card" : "Pay at pickup"
        }
    }

    private var variant: StatusChipVariant {
        if isRefundBack { return .neutral }
        return switch order.paymentState {
        case .authorized, .paid, .collectedAtPickup: .success
        case .dueAtPickup, .unpaid: .warning
        case .partiallyRefunded, .refunded, .released, .releasing, .notCollected, .other: .neutral
        }
    }
}

/// What was ordered and what it came to.
@MainActor
struct OrderReceiptCard: View {
    let order: StorefrontOrderCore
    /// Once the bank sent a refund back: what is true of each amount.
    var refund: ReturnedRefundDTO?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the largest text sizes a price goes under what it is for.
        let row = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .trailing, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s2))
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(order.items) { line in
                row {
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        Text("\(line.quantity)\u{00D7}")
                            .scaledFont(14, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(line.name)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            if let made = line.modifiersSummary, !made.isEmpty {
                                Text(made).scaledFont(12.5).foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            if let note = line.itemNote, !note.isEmpty {
                                Text("\u{201C}\(note)\u{201D}").scaledFont(12.5).foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let total = line.lineTotalText {
                        Text(total).scaledFont(14).monospacedDigit().foregroundStyle(Theme.Color.appText).wholePrice()
                    }
                }
                .accessibilityElement(children: .combine)
            }
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            if let text = order.subtotalText { amount("Subtotal", text) }
            if order.discountCents > 0, let text = order.discountText {
                amount(order.usedReward ? "Punch card reward" : "Coupon", text)
            }
            if let way = order.fulfillment, let label = way.label, let fee = way.feeText {
                amount(label, fee)
                ForEach(Array(way.bigItems.enumerated()), id: \.offset) { amount($0.element.label, $0.element.chargeText) }
            }
            if order.taxCents > 0, let text = order.taxText { amount("Tax", text) }
            if order.tipCents > 0, let text = order.tipText { amount("Tip", text) }
            amount("Total", order.totalText, strong: true)
            if let gift = order.giftCard, let paid = gift.appliedText {
                // The server's words are the amount alone; it comes off what is due, as in the bag.
                amount("Gift card \(StorefrontCheckoutSheet.ending(gift.last4))", paid.hasPrefix("-") ? paid : "-\(paid)")
                if !order.needsNoCard, let due = order.amountDueText { amount("Your card", due) }
                if gift.refundedCents > 0, let back = gift.refundedText { amount("Back on the gift card", back) }
            }
            if let refund {
                ForEach(refund.lines) { amount($0.label, $0.text) }
            } else if order.refundedCents > 0, let text = order.refundedText {
                amount("Refunded", text)
            }
            if let text = order.giftCard?.refundText, order.refundedCents < order.totalCents {
                Text(text)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("orderTracker.giftRefund")
            }
            if let note = order.customerNote, !note.isEmpty {
                Text("Note: \(note)")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderTracker.receipt")
    }

    private func amount(_ label: String, _ text: String, strong: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(strong ? Theme.Color.appText : Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s2)
            Text(text).monospacedDigit().foregroundStyle(Theme.Color.appText).wholePrice()
        }
        .scaledFont(strong ? 16 : 14, weight: strong ? .bold : .regular)
        .accessibilityElement(children: .combine)
    }
}

/// The four digits the buyer says at the counter, once the order is ready. The shop types them in and never sees them.
struct OrderPickupCode: View {
    let code: String
    let isRenewing: Bool
    let onRenew: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
                : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s3))
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your pickup code")
                        .scaledFont(16, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Say it when you collect. The shop types it in.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s2) }
                Text(code)
                    .scaledFont(36, weight: .heavy)
                    .monospacedDigit()
                    .tracking(6)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize()
                    .accessibilityLabel(code.map(String.init).joined(separator: " "))
                    .accessibilityIdentifier("orderTracker.pickupCode")
            }
            Button(action: onRenew) {
                Text(isRenewing ? "Getting a new code\u{2026}" : "Did someone else see it? Get a new code")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .multilineTextAlignment(.leading)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .disabled(isRenewing)
            .accessibilityIdentifier("orderTracker.newPickupCode")
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}
