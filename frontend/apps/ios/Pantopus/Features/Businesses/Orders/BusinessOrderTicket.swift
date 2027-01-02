//
//  BusinessOrderTicket.swift
//  Pantopus
//
//  One order on the counter's screen (Wave D), readable at arm's length: its number, the customer's first name, how it
//  is paid, what to make, and the buttons the server says this member may use.
//

import SwiftUI

@MainActor
struct BusinessOrderTicket: View {
    struct Actions {
        let onPick: @MainActor (Int) -> Void
        let onAccept: @MainActor () -> Void
        let onDecline: @MainActor () -> Void
        let onMove: @MainActor (BusinessOrderStatusBody.Status) -> Void
        let onMissed: @MainActor () -> Void
        let onRefund: @MainActor () -> Void
        /// "We can't refund this", to a customer who asked.
        let onDeclineRefund: @MainActor () -> Void
        let returns: BusinessReturnActions
        /// An order with a pickup code: the counter's money and the code.
        let handOver: BusinessOrderHandOver.Actions
        /// One the shop brings or ships.
        let delivery: BusinessOrderDeliveryActions
        /// "Not picked up?", asked at the ticket's own button on a big screen; phones ask from the screen.
        let missedQuestion: @MainActor (DialogPlace) -> OrderMissedQuestion
    }

    let order: BusinessOrderDTO
    let isFocused: Bool
    let isBusy: Bool
    let minutes: Int
    let actions: Actions

    private var isNew: Bool {
        order.status == .placed
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            head
            if let side = order.carSide, order.status.isOpen {
                BusinessOrderCarSide(side: side, firstName: order.customer.firstName)
            }
            BusinessOrderDeliveryHead(order: order, loadPhoto: actions.delivery.photo, loadSeal: actions.delivery.sealPhoto)
            lines
            if let note = order.customerNote, !note.isEmpty {
                Text("\u{201C}\(note)\u{201D}")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(paidWith, id: \.self) { line in
                Text(line)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let why = order.declineReason, !why.isEmpty, !order.status.isOpen {
                Text(why)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let note = order.returnedNote, !note.isEmpty {
                StorefrontNotice(icon: .alertCircle, text: note, tone: .warning)
                    .accessibilityIdentifier("businessOrders.returnedNote")
            }
            if let ask = order.refundAsk { BusinessRefundAsk(ask: ask, isBusy: isBusy, actions: actions) }
            if let sentBack = order.orderReturn { BusinessOrderReturnCard(sentBack: sentBack, isBusy: isBusy, actions: actions.returns) }
            // The register may have it all the same: the server says whether to look there first.
            if let words = order.externalSync?.todo ?? order.externalSync?.error {
                Text(words)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.warningStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
            buttons
        }
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(isNew || isFocused ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isFocused ? 3 : isNew ? 2 : 1)
        )
        .animation(.easeInOut(duration: 0.3), value: isFocused)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOrders.ticket.\(order.orderNumber)")
    }

    // MARK: - Who and how

    private var head: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .center, spacing: Spacing.s2) {
                    number
                    clock
                    Spacer(minLength: Spacing.s2)
                    StorefrontPaymentChip(order: order.core, showsTotal: true)
                }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    number
                    clock
                    StorefrontPaymentChip(order: order.core, showsTotal: true)
                }
            }
            if let pickup = order.scheduledPickupText, order.scheduledForAt != nil {
                StatusChip("\(order.core.isPickup ? "Pickup" : "Deliver") \(pickup)", variant: .business, icon: .calendarClock)
                    .accessibilityIdentifier("businessOrders.pickupTime")
            }
            if let place = order.pickupPlace {
                HStack(alignment: .top, spacing: Spacing.s1) {
                    Icon(.mapPin, size: 15, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    Text(place)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(order.core.isPickup ? "Pickup at" : "From") \(place)")
                .accessibilityIdentifier("businessOrders.pickupPlace")
            }
            Text(customer)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var number: some View {
        Text(order.orderNumber)
            .scaledFont(24, weight: .heavy)
            .tracking(-0.4)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize()
            .accessibilityLabel("Order \(order.orderNumber)")
    }

    @ViewBuilder private var clock: some View {
        if isNew, let deadline = StorefrontTime.date(order.acceptDeadlineAt) {
            TimelineView(.periodic(from: .now, by: 10)) { context in
                let left = deadline.timeIntervalSince(context.date)
                StatusChip(
                    Self.acceptWords(left, until: deadline, zone: shopZone),
                    variant: left > 300 ? .warning : .error,
                    icon: .timer
                )
            }
        } else if order.isHeldForLater, let start = StorefrontTime.date(order.startPrepAt) {
            StatusChip("Start \(Self.startWords(start, zone: shopZone))", icon: .clock)
        } else if order.status == .accepted || order.status == .preparing, order.shipping == nil,
                  let ready = StorefrontTime.date(order.readyByAt) {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                StatusChip(
                    "\(order.core.isPickup ? "Ready" : "Pack") by \(StorefrontTime.clock(ready, in: shopZone))",
                    variant: ready > context.date ? .business : .warning,
                    icon: .clock
                )
            }
        } else if !order.status.isOpen {
            StatusChip(
                order.isUnconfirmed ? "Closed after a day" : order.core.isPickup ? Self.ended(order.status) : order.statusText ?? Self
                    .ended(order.status),
                variant: order.status == .completed && !order.isUnconfirmed ? .success : .neutral
            )
        }
    }

    /// The clock an order for later is told on: the business's own, as its "Pickup" words are, wherever the phone is.
    /// Nil (the phone's) for an order as soon as possible.
    private var shopZone: TimeZone? {
        order.pickupTimezone.flatMap(TimeZone.init(identifier:))
    }

    // MARK: - What

    private var lines: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            // What was left out of one that is brought isn't packed.
            ForEach(order.items.filter { quantity(of: $0) > 0 }) { line in
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(quantity(of: line))\u{00D7} \(line.name)")
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    if let made = line.modifiersSummary, !made.isEmpty {
                        Text(made)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                    }
                    if let note = line.itemNote, !note.isEmpty {
                        Text("\u{201C}\(note)\u{201D}")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    // MARK: - What next

    private var prepaid: Bool {
        order.paymentMode == .prepaid
    }

    private var buttons: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if order.allows(.accept) {
                // One that is shipped isn't made to a time: nothing asks for one.
                if order.shipping == nil { prepTimes }
                main(acceptTitle) { actions.onAccept() }
                    .accessibilityIdentifier("businessOrders.accept")
            }
            if let delivery = order.delivery {
                if order.status.isOpen, !isNew {
                    BusinessOrderDeliverySteps(order: order, delivery: delivery, isBusy: isBusy, actions: actions.delivery) {
                        actions.onMove(.ready)
                    }
                }
            } else if let shipping = order.shipping {
                if order.status.isOpen, !isNew {
                    BusinessOrderShippingSteps(order: order, shipping: shipping, isBusy: isBusy, actions: actions.delivery) {
                        actions.onMove(.ready)
                    }
                }
            } else if order.allows(.ready), !order.isHeldForLater {
                main("Ready for pickup", fill: Theme.Color.successSolid) { actions.onMove(.ready) }
                    .accessibilityIdentifier("businessOrders.ready")
            } else if order.needsPickupCode {
                BusinessOrderHandOver(order: order, isBusy: isBusy, actions: actions.handOver)
            } else if order.allows(.completed), !order.isHeldForLater {
                main(prepaid ? "Picked up" : "Picked up and paid \(order.totalText)") { actions.onMove(.completed) }
                    .accessibilityIdentifier("businessOrders.completed")
            }
            if WideLayout.isBigScreen {
                // A column of the board is narrower than a phone.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s4) { smallButtons }
                    VStack(alignment: .leading, spacing: Spacing.s0) { smallButtons }
                }
            } else {
                HStack(spacing: Spacing.s4) { smallButtons }
            }
        }
        .disabled(isBusy)
    }

    /// The words under the big button: ready early, not picked up, decline or cancel, refund.
    @ViewBuilder private var smallButtons: some View {
        // Its time is still to come, so saying it's ready is there, but not in the way.
        if order.allows(.ready), order.isHeldForLater {
            plain(order.core.isPickup ? "Mark ready early" : "Mark packed early", ink: Theme.Color.business) { actions.onMove(.ready) }
                .accessibilityIdentifier("businessOrders.ready")
        }
        if order.status == .ready, order.allows(.noShow) {
            plain("Not picked up") { actions.onMissed() }
                .accessibilityIdentifier("businessOrders.noShow")
                .dialogsOpenHere { $0.modifier(actions.missedQuestion(.button(order.id))) }
        }
        if order.allows(.decline) {
            plain("Decline or sold out") { actions.onDecline() }
                .accessibilityIdentifier("businessOrders.decline")
        } else if order.allows(.cancel) {
            plain(isCalledOff ? "Finish cancelling" : "Cancel order") { actions.onDecline() }
                .accessibilityIdentifier("businessOrders.cancel")
        }
        // While the customer asks for it, the refund's own button is in what they ask.
        if order.canRefund, order.allows(.refund), order.refundAsk?.isOpen != true {
            plain("Refund") { actions.onRefund() }
                .accessibilityIdentifier("businessOrders.refund")
        }
    }

    private var prepTimes: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(order.scheduledForAt == nil ? "Ready in" : "Time to make it")
                .scaledFont(12.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(Set([10, 15, 20, 30, minutes]).sorted(), id: \.self) { choice in
                        let on = choice == minutes
                        Button { actions.onPick(choice) } label: {
                            Text("\(choice) min")
                                .scaledFont(14, weight: .bold)
                                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                                .padding(.horizontal, 14)
                                .frame(minHeight: 40)
                                .background(Capsule().fill(on ? Theme.Color.businessSolid : Theme.Color.appSurfaceSunken))
                                .pointerLift(cornerRadius: Radii.pill)
                                .hitArea(vertical: 2)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                        .accessibilityIdentifier("businessOrders.prep.\(choice)")
                    }
                }
            }
        }
    }

    private func main(_ title: String, fill: Color = Theme.Color.businessSolid, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack {
                Text(title)
                    .scaledFont(17, weight: .bold)
                    .multilineTextAlignment(.center)
                    .opacity(isBusy ? 0 : 1)
                if isBusy { ProgressView().tint(Theme.Color.appTextInverse) }
            }
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(fill, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    private func plain(_ title: String, ink: Color = Theme.Color.error, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(ink)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Words

private extension BusinessOrderTicket {
    var customer: String {
        var parts = [order.customer.firstName]
        if order.customer.isVerifiedHome { parts.append("Verified home") }
        if order.customer.isGuest { parts.append("Guest") }
        switch order.customer.pastOrders {
        case 0: if !order.customer.isGuest { parts.append("First order") }
        case 1: parts.append("1 past order")
        default: parts.append("\(order.customer.pastOrders) past orders")
        }
        return parts.joined(separator: " \u{00B7} ")
    }

    var isCalledOff: Bool {
        order.delivery?.isCalledOff ?? order.shipping?.isCalledOff ?? false
    }

    var acceptTitle: String {
        if order.shipping != nil { return prepaid ? "Accept & charge" : "Accept order" }
        // For later, the minutes say when to start, not when it is ready.
        return (prepaid ? "Accept & charge" : "Accept pickup") + (order.scheduledForAt == nil ? " (\(minutes) min)" : "")
    }

    /// "Punch card reward used: -$5.00", and "Gift card ending 7K2M paid $7.50, their card $2.54".
    var paidWith: [String] {
        var words: [String] = []
        if order.usedReward { words.append("Punch card reward used" + (order.discountText.map { ": \($0)" } ?? "")) }
        if let gift = order.giftCard, let paid = gift.appliedText {
            let card = "Gift card \(StorefrontCheckoutSheet.ending(gift.last4)) \(order.status == .placed ? "pays" : "paid") \(paid)"
            words.append(card + (order.needsNoCard ? "" : order.amountDueText.map { ", their card \($0)" } ?? ""))
        }
        return words
    }

    func quantity(of line: StorefrontOrderLineDTO) -> Int {
        order.core.left(of: line)
    }

    /// "Accept within 12 min"; an order for later can wait longer: "Accept by Sat 10:00 AM".
    static func acceptWords(_ left: TimeInterval, until deadline: Date, zone: TimeZone?) -> String {
        if left <= 60 { return "Accept now" }
        if left <= 2 * 60 * 60 { return "Accept within \(Int((left / 60).rounded(.up))) min" }
        var style = Date.FormatStyle.dateTime.weekday(.abbreviated).hour().minute()
        if let zone { style.timeZone = zone }
        return "Accept by \(deadline.formatted(style))"
    }

    /// "at 8:45 AM" today, "tomorrow at 8:45 AM", "Sun, Dec 27 at 8:45 AM": a weekday alone could be this week's.
    static func startWords(_ start: Date, zone: TimeZone?) -> String {
        var calendar = Calendar.current
        if let zone { calendar.timeZone = zone }
        if calendar.isDateInToday(start) || calendar.isDateInTomorrow(start) { return StorefrontTime.backWords(start, in: zone) }
        var day = Date.FormatStyle.dateTime.weekday(.abbreviated).month(.abbreviated).day()
        if let zone { day.timeZone = zone }
        return "\(start.formatted(day)) at \(StorefrontTime.clock(start, in: zone))"
    }

    static func ended(_ status: StorefrontOrderStatus) -> String {
        switch status {
        case .completed: "Picked up"
        case .declined: "Declined"
        case .expired: "Not accepted in time"
        case .noShow: "Not picked up"
        default: "Cancelled"
        }
    }
}

/// What the customer asks for, in their words, and the shop's two answers (contract 14, section 8). Paying back is the
/// refund sheet there is; "We can't" is a word to the customer, never money.
private struct BusinessRefundAsk: View {
    let ask: OrderRefundAskDTO
    let isBusy: Bool
    let actions: BusinessOrderTicket.Actions

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let title = ask.title {
                Text(title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            if let words = ask.words, !words.isEmpty {
                Text("\u{201C}\(words)\u{201D}")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let line = ask.line {
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if ask.isOpen { NeedsYouActs(acts: acts, fill: Theme.Color.businessSolid).padding(.top, Spacing.s1) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOrders.refundAsk")
    }

    private var acts: [NeedsYouActLabel] {
        var acts: [NeedsYouActLabel] = []
        if let refund = ask.refund {
            acts.append(NeedsYouActLabel(
                title: refund.label,
                isMain: true,
                rests: isBusy,
                identifier: "businessOrders.refundAsk.yes"
            ) { actions.onRefund() })
        }
        if let decline = ask.decline {
            acts.append(NeedsYouActLabel(
                title: decline.label,
                isMain: false,
                rests: isBusy,
                identifier: "businessOrders.refundAsk.no"
            ) { actions.onDeclineRefund() })
        }
        return acts
    }
}

/// Asked before an order nobody came for is closed.
struct OrderMissedQuestion: ViewModifier {
    /// The one being asked about; nil once answered.
    @Binding var target: BusinessOrderDTO?
    let place: DialogPlace
    let onMissed: @MainActor (BusinessOrderDTO) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Not picked up?",
            isPresented: place.isPresented($target),
            titleVisibility: .visible,
            presenting: target
        ) { order in
            Button("Mark as not picked up", role: .destructive) { onMissed(order) }
            Button("Cancel", role: .cancel) {}
        } message: { order in
            Text("\(order.customer.firstName) ordered to pay at pickup and didn't come.")
        }
    }
}
