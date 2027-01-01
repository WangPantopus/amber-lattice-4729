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
    /// "Remind me to order this again", on an order that was picked up.
    @State private var reminder: OrderReminderModel
    @State private var asksToCancel = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Kept behind the hub's other segments, where it is open beside My orders.
    @Environment(\.isHiddenSubTab) private var isHidden
    @Environment(\.scenePhase) private var scenePhase
    /// The screen's width, for the pass and the receipt side by side on a wide screen.
    @State private var width: CGFloat = 0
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
        _reminder = State(initialValue: OrderReminderModel(orderId: orderId))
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
        // Read once the order is picked up: then there is something to remind about.
        .task(id: model.order?.status == .completed) { await readReminder() }
        .looksAfterAddress(model)
        .onChange(of: isHidden, initial: true) { was, isHidden in
            model.isHidden = isHidden
            if was, !isHidden { Task { await readAgain() } }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, !isHidden { Task { await readAgain() } }
        }
        // A cover has no tab stack around it, so the chat takes the reading column here (its own bar still spans the window).
        // Nor is it beside My orders, when the order it covers is.
        .fullScreenCover(item: $model.chat) {
            BookingChatScreen(chat: $0).readableColumn().sheetLeavesScreenColumn().environment(\.closesChatSheet) { model.chat = nil }
        }
        .sheet(item: $model.review) { review in
            BusinessReviewSheet(
                model: review,
                onPosted: { _ in model.reviewClosed("Thanks! Your review is posted.", posted: true) },
                onClose: { model.reviewClosed($0, posted: false) }
            )
        }
        .decision(helpDecision, text: helpText) { _, tap in
            if let order = model.order { model.help.tapped(tap, on: order) }
        }
        .navigationBarHiddenUnlessBesideList()
        .accessibilityIdentifier("orderTracker")
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ScrollView {
                // Where the order will be: the pass and its steps, the receipt beside them on a wide screen.
                WideColumns {
                    VStack(spacing: Spacing.s4) {
                        Shimmer(height: 150, cornerRadius: Radii.xl)
                        Shimmer(height: 60, cornerRadius: Radii.lg)
                    }
                    .placeColumn(.leading, order: 0)
                    Shimmer(height: 180, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                .padding(Spacing.s4)
                .frame(maxWidth: WideLayout.splits(width: width, dynamicTypeSize: typeSize) ? .infinity : 640)
                .frame(maxWidth: .infinity)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .wideColumnsScreen()
            .accessibilityIdentifier("orderTracker.loading")
        case let .loaded(order):
            loaded(order)
        case .gone:
            message(
                icon: .receipt,
                headline: "We couldn't find this order",
                text: "It may belong to another account. Your own orders are in the menu, in Orders, bookings & rewards."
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
            // On a wide screen: the pass, where it stands and what to do in one column, the receipt beside it.
            // Elsewhere one column, in this order, as on a phone.
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    pass(order)
                    // Nobody said that it was picked up: there is no last step to light.
                    if !order.isUnconfirmed { OrderSteps(status: order.status, delivery: order.delivery) }
                    standing(order)
                    // What they can do comes before where it goes, once something is wrong with it.
                    if let delivery = order.delivery, delivery.line == nil { deliveryCard(order, delivery) }
                    if let side = order.carSide { OrderCarSide(order: order, side: side, model: model) }
                    if let code = order.pickupCode {
                        OrderPickupCode(code: code, isRenewing: model.isRenewingCode) { Task { await model.renewCode() } }
                    }
                    // How a request stands comes before anything else there is to do.
                    if let help = order.help, !help.isChoosing { OrderHelpSection(order: order, help: help, model: model.help) }
                    finished(order)
                    buttons(order)
                    if order.status == .completed { OrderReminderCard(model: reminder) }
                    if let help = order.help, help.isChoosing { OrderHelpSection(order: order, help: help, model: model.help) }
                    if let delivery = order.delivery, delivery.line != nil { deliveryCard(order, delivery) }
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    receipt(order)
                }
                // In one column the gap is the stack's own; beside the other column it is left out.
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: WideLayout.splits(width: width, dynamicTypeSize: typeSize) ? .infinity : 640)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await readAgain() }
        .sensoryFeedback(.success, trigger: order.status) { _, new in new == .ready && order.delivery == nil }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // On a window that holds two columns the order takes the window's whole width (`WideColumns`).
        .wideColumnsScreen()
        .accessibilityIdentifier("orderTracker.loaded")
    }

    /// The receipt, and Cancel while the order can be cancelled.
    @ViewBuilder
    private func receipt(_ order: StorefrontOrderDTO) -> some View {
        OrderReceiptCard(order: order.core, refund: order.refund)
        if let paid = order.paidWith {
            Text(paid)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 2)
                .accessibilityIdentifier("orderTracker.paidWith")
        }
        if order.canCancel {
            Button { asksToCancel = true } label: {
                Text(model.isCancelling ? "Cancelling\u{2026}" : "Cancel order")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerRowHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .confirmationDialog("Cancel this order?", isPresented: $asksToCancel, titleVisibility: .visible) {
                Button("Cancel order", role: .destructive) { Task { await model.cancel() } }
                Button("Keep it", role: .cancel) {}
            } message: {
                Text(order.paymentMode == .prepaid ? OrderMoneyWords.ifCancelled(order) : "Nothing has been charged.")
            }
            .disabled(model.isCancelling)
            .accessibilityIdentifier("orderTracker.cancel")
        }
    }

    // MARK: - The pass

    /// `chip` nil where it has a row of its own (`pass`).
    private func passRow(_ order: StorefrontOrderDTO, chip: StorefrontPaymentChip?) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s3))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s3))
        return layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(passLabel(order))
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
                if let pickup = order.scheduledPickupText, order.delivery?.state != .back {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                        Icon(.calendarClock, size: 13, color: Theme.Color.business)
                        Text("\(order.delivery == nil ? "Pickup" : "Planned for") \(pickup)")
                            .scaledFont(13.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 2)
                    if let zone = StorefrontTime.otherZoneName(order.pickupTimezone) {
                        Text("Times are where \(order.business.name) is: \(zone).")
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("orderTracker.timeZone")
                    }
                }
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s2) }
            VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: Spacing.s1) {
                Text(order.totalText)
                    .scaledFont(20, weight: .heavy)
                    .monospacedDigit()
                    .wholePrice()
                    .foregroundStyle(Theme.Color.appText)
                chip
            }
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
        if order.delivery == nil, let place = mapsPlace(order.business) {
            MapsAsk { ask in
                quiet("Directions", icon: .navigation) { ask(place) }
                    .accessibilityHint("Asks which maps app to open")
                    .accessibilityIdentifier("orderTracker.directions")
            }
        }
        quiet(model.isOpeningChat ? "Opening\u{2026}" : "Message", icon: .messageCircle) { Task { await model.message() } }
            .disabled(model.isOpeningChat)
            .accessibilityLabel("Message \(order.business.name)")
            .accessibilityIdentifier("orderTracker.message.business")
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
            .pointerLift()
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Reading again

private extension OrderTrackerView {
    func readAgain() async {
        await model.refresh()
        await readReminder()
    }

    func readReminder() async {
        guard let order = model.order, order.status == .completed else { return }
        reminder.pickedUp(at: order.completedAt, zone: order.pickupTimezone)
        await reminder.read()
    }
}

// MARK: - The pass, whole

private extension OrderTrackerView {
    func passLabel(_ order: StorefrontOrderDTO) -> String {
        if order.carSide != nil { return "They bring it to your car" }
        return order.status.isOpen && !order.needsPickupCode && order.delivery == nil ? "Show at the counter" : "Order number"
    }

    func mapsPlace(_ business: StorefrontOrderDTO.Business) -> MapsPlace? {
        guard let latitude = business.latitude, let longitude = business.longitude else { return nil }
        return .point(latitude: latitude, longitude: longitude, name: business.name)
    }

    func pass(_ order: StorefrontOrderDTO) -> some View {
        let chip = StorefrontPaymentChip(order: order.core, isRefundBack: order.refund != nil)
        // How much came back is a longer line than fits beside the order's number: it has the row under them.
        let isLong = order.partlyRefunded != nil && !typeSize.isAccessibilitySize
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            passRow(order, chip: isLong ? nil : chip)
            if isLong { chip }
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
}

// MARK: - Where it stands

private extension OrderTrackerView {
    var helpDecision: Binding<Decision?> {
        Binding(
            get: { model.order.flatMap(model.help.decision) },
            set: { if $0 == nil { model.help.close() } }
        )
    }

    /// What is being written: to the shop, or to the team.
    var helpText: Binding<String> {
        @Bindable var help = model.help
        if case .team = help.step { return $help.letter }
        return help.asksForDetail(on: model.order) ? $help.detail : $help.own
    }

    func standing(_ order: StorefrontOrderDTO) -> some View {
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
                    .accessibilityIdentifier(order.delivery == nil ? "" : "orderTracker.delivery.says")
            }
            if let line = order.delivery?.line {
                StorefrontNotice(icon: .alertCircle, text: line, tone: .warning)
                    .padding(.top, Spacing.s1)
                    .accessibilityIdentifier("orderTracker.delivery.line")
            }
        }
    }

    func deliveryCard(_ order: StorefrontOrderDTO, _ delivery: OrderDeliveryDTO) -> some View {
        OrderDeliveryCard(order: order, delivery: delivery, model: model)
    }

    func headline(_ order: StorefrontOrderDTO) -> String {
        if order.isUnconfirmed { return "This order was closed" }
        if let delivery = order.delivery, let words = OrderDeliveryWords.headline(order, delivery) { return words }
        return switch order.status {
        case .pendingPayment: "Checking your card\u{2026}"
        case .placed: justPlaced ? "Order sent! Waiting for \(order.business.name)" : "Waiting for \(order.business.name) to accept"
        case .accepted, .preparing: accepted(order)
        case .ready: "Ready for pickup!"
        // The line under it says whether and when it was picked up.
        case .completed: order.receiptLine == nil ? "Picked up" : "Completed"
        case .declined, .expired: "\(order.business.name) couldn't take this order"
        case .cancelled: "This order was cancelled"
        case .noShow: "This order wasn't picked up"
        case .other: order.statusText ?? "In progress"
        }
    }

    func accepted(_ order: StorefrontOrderDTO) -> String {
        if order.scheduledPickupText != nil { return "Accepted. It will be ready at your pickup time" }
        return readyTime(order).map { "Accepted \u{00B7} ready around \($0)" } ?? "Accepted"
    }

    func readyTime(_ order: StorefrontOrderDTO) -> String? {
        StorefrontTime.date(order.readyByAt).map { StorefrontTime.clock($0) }
    }

    /// The bank sent the refund back: only the server knows where the money is, and its reason says it already.
    private func sentBack(_ order: StorefrontOrderDTO) -> String? {
        guard let refund = order.refund else { return nil }
        return order.declineReason.flatMap { $0.isEmpty ? nil : $0 } ?? refund.sentence
    }

    private func codeLater(_ order: StorefrontOrderDTO) -> String? {
        order.needsPickupCode && order.status != .ready ? "Your pickup code shows here once it's ready." : nil
    }

    func detail(_ order: StorefrontOrderDTO) -> String? {
        let card = order.paymentMode == .prepaid
        if order.isUnconfirmed {
            return "Nobody marked it as picked up, so it was closed after a day. If you didn't get it, ask \(order.business.name)."
        }
        if let delivery = order.delivery, OrderDeliveryWords.headline(order, delivery) != nil {
            return OrderDeliveryWords.detail(order, delivery)?.nilIfBlank
        }
        switch order.status {
        case .pendingPayment:
            return "This usually takes a few seconds."
        case .placed:
            return card ? OrderMoneyWords.held(order)
                : order.carSide == nil ? "You pay at the counter when you pick up." : "You pay when they bring it out."
        case .accepted, .preparing, .ready:
            // At the car everything else there is to know stands under it (`OrderCarSide`).
            if order.carSide != nil { return codeLater(order) }
            // A business that works from a home keeps its street to itself.
            let noStreet = (order.business.address ?? "").isEmpty
            let note = order.business.pickupInstructions ?? ""
            let street: String? = !noStreet ? nil
                : note.isEmpty ? "\(order.business.name) hasn't said where to pick this up. Send a message to ask."
                : "\(order.business.name) keeps its street private. If you need it, send a message to ask."
            let isPaid = card || order.paymentState == .collectedAtPickup
            return [order.business.pickupInstructions, street, isPaid ? nil : "Pay \(order.totalText) at the counter.", codeLater(order)]
                .compactMap { $0.flatMap { $0.isEmpty ? nil : $0 } }
                .joined(separator: "\n")
                .nilIfBlank
        case .declined, .expired:
            let why = order.declineReason.flatMap { $0.isEmpty ? nil : "\($0). " } ?? ""
            return sentBack(order) ?? why + (card ? OrderMoneyWords.letGo(order) : "Nothing was charged.")
        case .cancelled:
            let why = order.declineReason.flatMap { $0.isEmpty ? nil : "\($0). " } ?? ""
            return sentBack(order) ?? why + OrderMoneyWords.cancelled(order)
        case .completed, .noShow, .other:
            return order.receiptLine
        }
    }
}

private extension String {
    var nilIfBlank: String? {
        isEmpty ? nil : self
    }
}
