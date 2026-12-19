//
//  OrderTrackerView.swift
//  Pantopus
//
//  A storefront order, followed by its buyer (Wave D): the pass to show at the counter with its number, where it
//  stands in four steps, when it is ready, what is in it and what it came to, Directions, Message, and Cancel until
//  the business accepts. Once picked up: a review, and the same order again.
//

import SwiftUI

@MainActor
struct OrderTrackerView: View {
    @State private var model: OrderTrackerModel
    @State private var asksToCancel = false
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    private let justPlaced: Bool
    private let onBack: @MainActor () -> Void
    /// What "Order again" does where a checkout is already open; nil opens the business's page with the bag.
    private let onOrderAgain: (@MainActor (StorefrontOrderDTO) -> Void)?

    init(
        orderId: String,
        seed: StorefrontOrderDTO? = nil,
        justPlaced: Bool = false,
        onBack: @escaping @MainActor () -> Void,
        onOrderAgain: (@MainActor (StorefrontOrderDTO) -> Void)? = nil
    ) {
        _model = State(initialValue: OrderTrackerModel(orderId: orderId, seed: seed))
        self.justPlaced = justPlaced
        self.onBack = onBack
        self.onOrderAgain = onOrderAgain
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: model.order.map { "Order \($0.orderNumber)" } ?? "Order", onBack: onBack, action: nil)
                // In the checkout's sheet the grabber sits above it.
                .padding(.top, justPlaced ? Spacing.s3 : Spacing.s0)
                .background(Theme.Color.appSurface)
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) { toast }
        .task { await model.follow() }
        .fullScreenCover(item: $model.chat) { BookingChatScreen(chat: $0) }
        .sheet(item: $model.review) { review in
            BusinessReviewSheet(
                model: review,
                onPosted: { _ in model.reviewClosed("Thanks! Your review is posted.", posted: true) },
                onClose: { model.reviewClosed($0, posted: false) }
            )
        }
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("orderTracker")
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    Shimmer(height: 150, cornerRadius: Radii.xl)
                    Shimmer(height: 60, cornerRadius: Radii.lg)
                    Shimmer(height: 180, cornerRadius: Radii.lg)
                }
                .padding(Spacing.s4)
            }
            .accessibilityIdentifier("orderTracker.loading")
        case let .loaded(order):
            loaded(order)
        case .gone:
            message(
                icon: .receipt,
                headline: "We couldn't find this order",
                text: "It may belong to another account. Your own orders are under My orders in the menu."
            )
        case let .failed(text):
            message(icon: .alertCircle, headline: "Couldn't load this order", text: text)
        }
    }

    private func message(icon: PantopusIcon, headline: String, text: String) -> some View {
        EmptyState(
            icon: icon,
            headline: headline,
            subcopy: text,
            cta: EmptyState.CTA(title: "Try again") { await model.read() },
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
        .frame(maxHeight: .infinity)
        .accessibilityIdentifier("orderTracker.message")
    }

    @ViewBuilder private var toast: some View {
        if let toast = model.toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s8)
                .dismissToast(after: toast, minimum: 2.5) { model.toast = nil }
        }
    }

    private func loaded(_ order: StorefrontOrderDTO) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                pass(order)
                OrderSteps(status: order.status)
                standing(order)
                finished(order)
                buttons(order)
                OrderReceiptCard(order: order.core)
                if order.canCancel {
                    Button { asksToCancel = true } label: {
                        Text(model.isCancelling ? "Cancelling\u{2026}" : "Cancel order")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.error)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .confirmationDialog("Cancel this order?", isPresented: $asksToCancel, titleVisibility: .visible) {
                        Button("Cancel order", role: .destructive) { Task { await model.cancel() } }
                        Button("Keep it", role: .cancel) {}
                    } message: {
                        Text(model.order?.paymentMode == .prepaid ? "The hold on your card is let go." : "Nothing has been charged.")
                    }
                    .disabled(model.isCancelling)
                    .accessibilityIdentifier("orderTracker.cancel")
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await model.read() }
        .sensoryFeedback(.success, trigger: order.status) { _, new in new == .ready }
        .accessibilityIdentifier("orderTracker.loaded")
    }

    // MARK: - The pass

    private func pass(_ order: StorefrontOrderDTO) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s3))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s3))
        return layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(order.status.isOpen ? "Show at the counter" : "Order number")
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(order.orderNumber)
                    .scaledFont(34, weight: .heavy)
                    .tracking(-0.5)
                    .foregroundStyle(Theme.Color.business)
                    .accessibilityLabel("Order \(order.orderNumber)")
                Text(order.business.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let address = order.business.address {
                    Text(address)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s2) }
            VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: Spacing.s1) {
                Text(order.totalText)
                    .scaledFont(20, weight: .heavy)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                StorefrontPaymentChip(order: order.core)
            }
        }
        .padding(Spacing.s4)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.35), lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("orderTracker.pass")
    }

    // MARK: - Where it stands

    private func standing(_ order: StorefrontOrderDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(headline(order))
                .scaledFont(18, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits([.isHeader, .updatesFrequently])
                .accessibilityIdentifier("orderTracker.status")
            if let detail = detail(order) {
                Text(detail)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func headline(_ order: StorefrontOrderDTO) -> String {
        switch order.status {
        case .pendingPayment: "Checking your card\u{2026}"
        case .placed: justPlaced ? "Order sent! Waiting for \(order.business.name)" : "Waiting for \(order.business.name) to accept"
        case .accepted, .preparing: readyTime(order).map { "Accepted \u{00B7} ready around \($0)" } ?? "Accepted"
        case .ready: "Ready for pickup!"
        case .completed: "Picked up"
        case .declined, .expired: "\(order.business.name) couldn't take this order"
        case .cancelled: "This order was cancelled"
        case .noShow: "This order wasn't picked up"
        case .other: order.statusText ?? "In progress"
        }
    }

    private func readyTime(_ order: StorefrontOrderDTO) -> String? {
        StorefrontTime.date(order.readyByAt).map(StorefrontTime.clock)
    }

    private func detail(_ order: StorefrontOrderDTO) -> String? {
        let card = order.paymentMode == .prepaid
        switch order.status {
        case .pendingPayment:
            return "This usually takes a few seconds."
        case .placed:
            return card ? "Your card is held, and charged only when they accept." : "You pay at the counter when you pick up."
        case .accepted, .preparing, .ready:
            return [order.business.pickupInstructions, card ? nil : "Pay \(order.totalText) at the counter."]
                .compactMap { $0.flatMap { $0.isEmpty ? nil : $0 } }
                .joined(separator: "\n")
                .nilIfBlank
        case .declined, .expired:
            let why = order.declineReason.flatMap { $0.isEmpty ? nil : "\($0). " } ?? ""
            return why + (card ? "The hold on your card was let go: nothing was charged." : "Nothing was charged.")
        case .cancelled:
            let why = order.declineReason.flatMap { $0.isEmpty ? nil : "\($0). " } ?? ""
            return why + money(whenCancelled: order.paymentState)
        case .completed, .noShow, .other:
            return nil
        }
    }

    private func money(whenCancelled state: StorefrontPaymentState) -> String {
        switch state {
        case .refunded, .partiallyRefunded: "Your payment was sent back. Your bank can take a few days."
        case .paid: "Your payment is being sent back."
        default: "Nothing was charged."
        }
    }

    // MARK: - After

    @ViewBuilder
    private func finished(_ order: StorefrontOrderDTO) -> some View {
        if order.review != nil, !model.reviewed {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(order.review?.prompt ?? "How was \(order.business.name)?")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                if order.review?.paidCustomer == true {
                    PaidCustomerPill(text: "Verified paying customer")
                }
                PrimaryButton(title: "Leave a review") { model.writeReview() }
                    .accessibilityIdentifier("orderTracker.review")
            }
            .padding(14)
            .background(Theme.Color.successBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        if !order.status.isOpen, order.items.contains(where: { $0.catalogItemId != nil }) {
            GhostButton(title: "Order again") {
                if let onOrderAgain {
                    onOrderAgain(order)
                } else {
                    onBack()
                    StorefrontReorder.start(order)
                }
            }
            .accessibilityIdentifier("orderTracker.orderAgain")
        }
    }

    private func buttons(_ order: StorefrontOrderDTO) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { actionButtons(order) }
            VStack(spacing: Spacing.s2) { actionButtons(order) }
        }
    }

    @ViewBuilder
    private func actionButtons(_ order: StorefrontOrderDTO) -> some View {
        if let url = directions(order.business) {
            quiet("Directions", icon: .navigation) { openURL(url) }
                .accessibilityHint("Opens Maps")
                .accessibilityIdentifier("orderTracker.directions")
        }
        quiet(model.isOpeningChat ? "Opening\u{2026}" : "Message", icon: .messageCircle) { Task { await model.message() } }
            .disabled(model.isOpeningChat)
            .accessibilityLabel("Message \(order.business.name)")
            .accessibilityIdentifier("orderTracker.message.business")
    }

    private func directions(_ business: StorefrontOrderDTO.Business) -> URL? {
        guard let latitude = business.latitude, let longitude = business.longitude else { return nil }
        return URL(string: "https://maps.apple.com/?daddr=\(latitude),\(longitude)")
    }

    private func quiet(_ title: String, icon: PantopusIcon, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 16, color: Theme.Color.business)
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .fixedSize()
            }
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

private extension String {
    var nilIfBlank: String? {
        isEmpty ? nil : self
    }
}

// MARK: - Parts the lists share

/// Sent, Accepted, Ready, Picked up: the steps behind it filled, the one it is on lit.
@MainActor
struct OrderSteps: View {
    let status: StorefrontOrderStatus

    private static let names = ["Sent", "Accepted", "Ready", "Picked up"]

    /// Which step it is on; nil when it went no further.
    private var step: Int? {
        switch status {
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
                ForEach(Array(Self.names.enumerated()), id: \.offset) { index, name in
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
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            .animation(.easeInOut(duration: 0.3), value: step)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Step \(step + 1) of 4: \(Self.names[step])")
            .accessibilityIdentifier("orderTracker.steps")
        }
    }

    private func fill(_ index: Int, step: Int) -> Color {
        if index < step || step == 3 { return Theme.Color.successSolid }
        return index == step ? Theme.Color.businessSolid : Theme.Color.appSurfaceSunken
    }
}

/// Where an order's money stands, in the server's words.
@MainActor
struct StorefrontPaymentChip: View {
    let order: StorefrontOrderCore
    /// The amount after the words, for the business's ticket ("Paid · $24.50").
    var showsTotal = false

    var body: some View {
        StatusChip(showsTotal ? withTotal : words, variant: variant)
    }

    private var withTotal: String {
        if order.paymentState == .partiallyRefunded, let refunded = order.refundedText {
            return "\(refunded) of \(order.totalText) refunded"
        }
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
        case .dueAtPickup: return "Pay at pickup"
        case .collectedAtPickup: return "Paid at pickup"
        case .notCollected: return "Not paid"
        case .other: return order.paymentMode == .prepaid ? "By card" : "Pay at pickup"
        }
    }

    private var variant: StatusChipVariant {
        switch order.paymentState {
        case .authorized, .paid, .collectedAtPickup: .success
        case .dueAtPickup, .unpaid: .warning
        case .partiallyRefunded, .refunded, .released, .notCollected, .other: .neutral
        }
    }
}

/// What was ordered and what it came to.
@MainActor
struct OrderReceiptCard: View {
    let order: StorefrontOrderCore

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(order.items) { line in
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
                    Spacer(minLength: Spacing.s2)
                    if let total = line.lineTotalText {
                        Text(total).scaledFont(14).monospacedDigit().foregroundStyle(Theme.Color.appText)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            if let text = order.subtotalText { amount("Subtotal", text) }
            if order.discountCents > 0, let text = order.discountText { amount("Coupon", text) }
            if order.taxCents > 0, let text = order.taxText { amount("Tax", text) }
            if order.tipCents > 0, let text = order.tipText { amount("Tip", text) }
            amount("Total", order.totalText, strong: true)
            if order.refundedCents > 0, let text = order.refundedText { amount("Refunded", text) }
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
            Text(text).monospacedDigit().foregroundStyle(Theme.Color.appText)
        }
        .scaledFont(strong ? 16 : 14, weight: strong ? .bold : .regular)
        .accessibilityElement(children: .combine)
    }
}
