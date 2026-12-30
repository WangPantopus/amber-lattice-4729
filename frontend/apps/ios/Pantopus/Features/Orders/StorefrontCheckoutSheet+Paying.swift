//
//  StorefrontCheckoutSheet+Paying.swift
//  Pantopus
//
//  The lower half of "Your bag" (Wave D): the coupon, how to pay, a tip, what stands in the way, the server's lines and
//  the one button.
//

import SwiftUI

// MARK: - Coupon, payment, tip

extension StorefrontCheckoutSheet {
    @ViewBuilder
    func coupon(_ bag: StorefrontBag) -> some View {
        if let coupon = bag.coupon, model.mode == .prepaid {
            couponRow(icon: .ticketCheck, title: coupon.label, sub: model.preview?.discountText, button: "Remove") { model.removeCoupon() }
                .accessibilityIdentifier("checkout.coupon.on")
        } else if bag.coupon != nil {
            StorefrontNotice(icon: .ticket, text: "Your coupon comes off when you pay by card.")
        } else if model.mode == .prepaid, bag.usesReward != true {
            ForEach(model.offeredCoupons.prefix(2)) { saved in
                couponRow(icon: .ticket, title: saved.label, sub: saved.headline ?? saved.minPurchaseText, button: "Apply") {
                    model.apply(saved)
                }
                .accessibilityIdentifier("checkout.coupon.offer")
            }
            if typesCode {
                HStack(alignment: .bottom, spacing: Spacing.s2) {
                    PantopusTextField("Coupon code", text: $code, placeholder: "SPRING-4K7Q", identifier: "checkout.coupon.code")
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                    Button {
                        Keyboard.close()
                        model.apply(code: code)
                        typesCode = false
                    } label: {
                        Text("Apply")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(.horizontal, Spacing.s4)
                            .frame(minHeight: 44)
                            .background(Theme.Color.businessSolid, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                            .pointerLift()
                    }
                    .buttonStyle(.plain)
                    .disabled(code.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("checkout.coupon.apply")
                }
            } else {
                Button { typesCode = true } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.ticket, size: 15, color: Theme.Color.business)
                        Text("Enter a coupon code")
                            .scaledFont(13.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                    }
                    .pointerHighlight(outset: 6)
                    .hitArea(horizontal: 6, vertical: 12)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("checkout.coupon.enter")
            }
        }
    }

    func couponRow(
        icon: PantopusIcon,
        title: String,
        sub: String?,
        button: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon, size: 18, color: Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .scaledFont(14, weight: .bold)
                    .foregroundStyle(Theme.Color.business)
                if let sub {
                    Text(sub)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: Spacing.s2)
            Button(action: action) {
                Text(button)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .pointerHighlight(outset: Spacing.s2)
                    .hitArea(horizontal: 10, vertical: 14)
            }
            .buttonStyle(.plain)
            .disabled(model.isPlacing)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.business.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
        )
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder var payment: some View {
        if let modes = model.preview?.modes, modes.prepaid || modes.payAtPickup {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                title("How you pay")
                if modes.prepaid, modes.payAtPickup, !model.isBringing {
                    Picker("How you pay", selection: Binding(get: { model.mode }, set: { model.pay($0) })) {
                        Text("Apple Pay or card").tag(StorefrontPaymentMode.prepaid)
                        Text("Pay at pickup").tag(StorefrontPaymentMode.payAtPickup)
                    }
                    .pickerStyle(.segmented)
                    .disabled(model.isPlacing)
                    .accessibilityIdentifier("checkout.mode")
                }
                if let words = paymentWords(modes) {
                    Text(words)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    func paymentWords(_ modes: StorefrontPreviewDTO.Modes) -> String? {
        if model.isBringing, modes.payAtPickup { return "Pay at pickup isn\u{2019}t offered for delivery. You pay by card." }
        // What happens with the money stands beside the button.
        if model.preview?.beforeYouPay != nil {
            return model.mode == .payAtPickup ? modes.capText.map { "Up to \($0)." } : nil
        }
        guard model.mode == .payAtPickup else {
            if let preview = model.preview, !preview.needsCard {
                return preview.giftCard?.applied == true
                    ? "Your gift card pays for this order, only when \(model.businessName) accepts. No other card is needed."
                    : "There's nothing left to pay. No card is needed."
            }
            return "Your card is held now and charged only when \(model.businessName) accepts. If they can't, the hold is let go."
        }
        let cap = modes.capText.map { " Up to \($0)." } ?? ""
        return "No card now: pay \(model.goesToCar ? "when they bring it out" : "at the counter when you pick up").\(cap)"
    }

    var tips: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            title("Add a tip? Pantopus takes nothing from it.")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    tipChip("No tip", .none)
                    ForEach([10, 15, 20], id: \.self) { tipChip("\($0)%", .percent($0)) }
                    customTip
                }
            }
            if typesTip {
                HStack(alignment: .bottom, spacing: Spacing.s2) {
                    PantopusTextField(
                        "Tip in dollars",
                        text: $tipText,
                        placeholder: "3.00",
                        keyboardType: .decimalPad,
                        identifier: "checkout.tip.amount"
                    )
                    Button {
                        Keyboard.close()
                        typesTip = false
                        model.setTip(BusinessMoneyFormat.cents(fromDollars: tipText).map { .custom(cents: $0) } ?? .none)
                    } label: {
                        Text("Set")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                            .frame(minWidth: 44, minHeight: 44)
                            .pointerClickArea()
                            .pointerHighlight(cornerRadius: Radii.md)
                    }
                    .accessibilityIdentifier("checkout.tip.set")
                }
            }
        }
        .disabled(model.isPlacing)
    }

    func tipChip(_ label: String, _ tip: StorefrontCheckoutModel.Tip) -> some View {
        chip(label, on: model.tip == tip && !typesTip) {
            typesTip = false
            model.setTip(tip)
        }
    }

    var customTip: some View {
        var label = "Custom"
        var on = false
        if case let .custom(cents) = model.tip {
            label = BusinessMoneyFormat.money(cents)
            on = true
        }
        return chip(label, on: on || typesTip) { typesTip = true }
            .accessibilityIdentifier("checkout.tip.custom")
    }

    func chip(_ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .scaledFont(13.5, weight: .semibold)
                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(Capsule().fill(on ? Theme.Color.businessSolid : Theme.Color.appSurface))
                .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
                .hitArea(vertical: 2)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

// MARK: - What stands in the way, the total, the button

extension StorefrontCheckoutSheet {
    static let noticeId = "checkout.notice"
    static let problemId = "checkout.problem"

    @ViewBuilder var messages: some View {
        if let good = model.goodNews {
            StorefrontNotice(icon: .checkCircle, text: good, tone: .success)
                .accessibilityIdentifier("checkout.goodNews")
        }
        if let notice = model.notice ?? model.unknownOrder {
            StorefrontNotice(icon: .info, text: notice, tone: .warning)
                .accessibilityIdentifier(Self.noticeId)
                .id(Self.noticeId)
        }
        if let problem = model.problem {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                StorefrontNotice(icon: .alertCircle, text: problem.text(for: model.proof), tone: .error)
                    .accessibilityIdentifier(Self.problemId)
                if let fix = problem.fix { fixButton(fix) }
            }
            .id(Self.problemId)
        }
        if let failed = model.pricingFailed {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                StorefrontNotice(icon: .wifiOff, text: failed, tone: .error)
                GhostButton(title: "Try again") { await model.retryPricing() }
                    .accessibilityIdentifier("checkout.retry")
            }
        }
    }

    /// "Your ginger bowl is $13.90 now": it was suggested at another price. The server says both.
    @ViewBuilder var priceChanged: some View {
        if let missing {
            StorefrontNotice(icon: .info, text: missing, tone: .warning)
                .accessibilityIdentifier("checkout.missing")
        }
        if let changed = model.changed {
            StorefrontNotice(
                icon: .info,
                text: [changed.title, changed.line].compactMap(\.self).joined(separator: "\n"),
                tone: .warning
            )
            .accessibilityIdentifier("checkout.changed")
        }
    }

    @ViewBuilder
    func fixButton(_ fix: StorefrontProblem.Fix) -> some View {
        switch fix {
        case .payByCard:
            GhostButton(title: "Pay by card instead") { model.pay(.prepaid) }
                .accessibilityIdentifier("checkout.fix.card")
        case .payAtPickup:
            GhostButton(title: "Pay at pickup instead") { model.pay(.payAtPickup) }
                .accessibilityIdentifier("checkout.fix.pickup")
        case .schedule:
            GhostButton(title: "Schedule for later") { model.schedule(true) }
                .accessibilityIdentifier("checkout.fix.schedule")
        case .takeOutSoldOut:
            GhostButton(title: model.problem?.over.isEmpty == false ? "Take it out" : "Take out what's sold out") { model.takeOutSoldOut() }
                .accessibilityIdentifier("checkout.fix.soldOut")
        case .verify:
            // Until it is known which of them this person can verify, only the card is offered.
            if let proof = model.proof {
                // Someone with a home here started on that one; for anyone else the phone is the quick way.
                if proof.offersPhone, !proof.hasHome { verifyPhone(proof, kind: .business) }
                GhostButton(title: "Verify your home") {
                    // The bag waits on the phone while they do.
                    close()
                    PlanVerification.open()
                }
                .accessibilityIdentifier("checkout.fix.verify")
                if proof.offersPhone, proof.hasHome { verifyPhone(proof, kind: .ghost) }
            }
            if model.preview?.modes.prepaid == true {
                GhostButton(title: "Pay by card instead") { model.pay(.prepaid) }
                    .accessibilityIdentifier("checkout.fix.card")
            }
        }
    }

    func verifyPhone(_ proof: PickupProof, kind: PantopusButtonKind) -> some View {
        PantopusButton(title: "Verify your phone (30 sec)", kind: kind) {
            verifying = PhoneVerificationModel(number: proof.phoneNumber) {
                verifying = nil
                Task { await model.phoneVerified() }
            }
        }
        .accessibilityIdentifier("checkout.fix.phone")
    }

    @ViewBuilder var summary: some View {
        if let preview = model.preview {
            card {
                amount("Subtotal", preview.subtotalText)
                if preview.discountCents > 0, let text = preview.discountText {
                    amount(
                        preview.loyalty?.applied == true ? "Punch card reward" : preview.coupon?.label ?? "Coupon",
                        text,
                        ink: Theme.Color.success
                    )
                }
                if let fee = preview.fulfillment?.feeText { amount("Delivery", fee) }
                if isTaxOpen {
                    amount("Tax", "Once we know the address")
                } else if preview.taxCents > 0, let text = preview.taxText {
                    amount("Tax", text)
                }
                if preview.tipCents > 0, let text = preview.tipText { amount("Tip", text) }
                amount("Pantopus fee", "$0.00", ink: Theme.Color.success)
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                HStack {
                    Text(isTaxOpen ? "Total before tax" : "Total").scaledFont(17, weight: .bold)
                    Spacer()
                    Text(preview.totalText).scaledFont(17, weight: .bold).monospacedDigit().wholePrice()
                }
                .foregroundStyle(Theme.Color.appText)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("checkout.total")
                if let gift = preview.giftCard, gift.applied, let paid = gift.appliedText {
                    amount("Gift card \(Self.ending(gift.last4))", paid, ink: Theme.Color.success)
                    if let due = preview.amountDueText { amount("Left to pay", due) }
                }
            }
            .opacity(model.isPricing ? 0.55 : 1)
        } else if model.isPricing {
            Shimmer(height: 150, cornerRadius: Radii.lg)
        } else if model.isBringing, model.delivery.refused != nil {
            Text("Put right what\u{2019}s marked above to see your total.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// The tax isn't in the total yet: never shown as nothing.
    private var isTaxOpen: Bool {
        model.preview?.fulfillment?.taxKnown == false
    }

    func amount(_ label: String, _ text: String, ink: Color = Theme.Color.appText) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(ink == Theme.Color.appText ? Theme.Color.appTextSecondary : ink)
            Spacer(minLength: Spacing.s2)
            Text(text).monospacedDigit().foregroundStyle(ink).wholePrice()
        }
        .scaledFont(14)
        .accessibilityElement(children: .combine)
    }

    var bottom: some View {
        VStack(spacing: Spacing.s2) {
            if let line = model.cancelLine {
                Text(line)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    // It stays in place under the bag: at the largest sizes it would leave the bag no room.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                    .accessibilityIdentifier("checkout.cancelLine")
            }
            if model.asksForNewTotal, let total = model.preview.map({ $0.amountDueText ?? $0.totalText }) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    StorefrontNotice(
                        icon: .info,
                        text: model.bag?.setAside != nil
                            ? "Your coupon can\u{2019}t be used for \(model.isBringing ? "a delivery yet" : "this pickup time"). "
                            + "You\u{2019}d pay \(total). Your coupon stays saved."
                            : "Your coupon doesn\u{2019}t come off this order. You\u{2019}d pay \(total).",
                        tone: .warning
                    )
                    .accessibilityIdentifier("checkout.newTotal")
                    GhostButton(title: "Agree to \(total)") { model.agreeToNewTotal() }
                        .accessibilityIdentifier("checkout.newTotal.agree")
                    if model.isBringing, model.bag?.setAside != nil {
                        GhostButton(title: "Pick it up instead") { model.pickItUp() }
                            .accessibilityIdentifier("checkout.newTotal.pickup")
                    }
                }
            }
            Button {
                Keyboard.close()
                goOn()
            } label: {
                ZStack {
                    Text(placeTitle)
                        .scaledFont(16, weight: .semibold)
                        .multilineTextAlignment(.center)
                        .opacity(model.isPlacing ? 0 : 1)
                    if model.isPlacing { ProgressView().tint(Theme.Color.appTextInverse) }
                }
                // While it waits it says what to do first, so its words stay readable.
                .foregroundStyle(isWaiting ? Theme.Color.appText : Theme.Color.appTextInverse)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(maxWidth: .infinity, minHeight: 50)
                .background(
                    Theme.Color.businessSolid.opacity(isWaiting ? 0.25 : 1),
                    in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                )
                .pointerLift()
            }
            // The plain style would pale the words once more while it waits.
            .buttonStyle(WordsStayReadable())
            .disabled(!model.canPlace && !asksTime && !asksDeliveryTime)
            .accessibilityLabel(placeTitle)
            .accessibilityIdentifier("checkout.place")
            // Until a time is chosen it isn't known until when the shop would answer.
            if !model.owesTime, let words = model.preview?.beforeYouPay?.bag {
                Text(words)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    // As above: it never takes the bag's room.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                    .accessibilityIdentifier("checkout.beforeYouPay")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    private var isWaiting: Bool {
        !model.canPlace && !model.isPlacing && !asksTime && !asksDeliveryTime
    }

    private func goOn() {
        if asksDeliveryTime {
            picksDelivery = true
        } else if asksTime {
            picksTime = true
        } else {
            Task { await model.place() }
        }
    }

    /// The home is chosen, and the time for it is the next step.
    private var asksDeliveryTime: Bool {
        model.isBringing && model.delivery.address != nil && !model.delivery.isTyping && model.delivery.time == nil
            && !model.delivery.times.isEmpty && model.linesNotHere.isEmpty && !model.hasMarkedLine
    }

    /// Choosing a time is the next step.
    private var asksTime: Bool {
        model.needsTime && model.linesNotHere.isEmpty && !model.hasMarkedLine
    }

    var placeTitle: String {
        if model.asksForNewTotal { return "Review the new total to go on" }
        if !model.linesNotHere.isEmpty || model.hasMarkedLine || model.carGone { return "Fix what\u{2019}s marked above to go on" }
        if model.isBringing, let words = deliveryTitle { return words }
        if model.isApart || model.noneFits { return "Take one out to go on" }
        if model.timeGone { return "Look at your pickup time to go on" }
        if model.needsTime { return "Choose a pickup time" }
        guard let preview = model.preview else { return "Place order" }
        guard model.mode == .prepaid else { return "Place order \u{00B7} Pay \(preview.totalText) at pickup" }
        let due = preview.amountDueText ?? preview.totalText
        // With a card to pay by, the order is placed on the next sheet.
        let forPickup = !model.delivery.ways.isEmpty && !model.isBringing ? " for pickup" : ""
        return preview.needsCard ? "Continue to payment\(forPickup) \u{00B7} \(due)" : "Place order \u{00B7} \(due) due"
    }

    /// What is still to be said of a bag that is brought.
    private var deliveryTitle: String? {
        let delivery = model.delivery
        if delivery.refused != nil { return "Fix what\u{2019}s marked above to go on" }
        if delivery.isTyping { return "Finish who it\u{2019}s for to go on" }
        if delivery.address == nil { return "Choose where it goes" }
        return delivery.time == nil ? "Choose a delivery time" : nil
    }
}
