//
//  BusinessOrderRefundSheet.swift
//  Pantopus
//
//  A shop gives money back: all of it, or a part (contract 14, section 8). Money goes out once: with the figure from the
//  moment the sheet opened, so what somebody else refunds meanwhile stops it, here and at the server.
//

import SwiftUI

/// All of it back, or a part.
@MainActor
struct BusinessOrderRefundSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var isPart = false
    @State private var amount = ""
    @State private var note = ""
    /// Whether the punch-card reward they used comes back too.
    @State private var givesReward = true
    @State private var error: String?
    @State private var isSending = false
    /// A refund whose answer never came: it is finished before anything else goes back.
    @State private var waiting: BusinessRefundAttempt?
    /// "Check and finish" was pressed, and there was no answer again.
    @State private var isStillWaiting = false
    /// "Maya took this back. Refund anyway?"
    @State private var confirming: StorefrontFailure.Confirm?
    /// What "Refund anyway" would send.
    @State private var refused: BusinessRefundAttempt?
    /// The order as it was when the sheet opened, or started again. Every amount here is from it, and what had been refunded
    /// then goes along: a colleague's refund in between is never topped with the same one, nor does a button change its amount
    /// under a finger.
    @State private var order: BusinessOrderDTO
    /// The newest copy that says what was refunded. A live message's says nothing about it, and takes no stop away again.
    @State private var newest: BusinessOrderDTO
    /// Why a try from here stopped halfway: said in place of a refund by somebody else.
    @State private var reason: String?
    /// The request that was on the ticket when its button was pressed; after "Start again" the one that is there now.
    @State private var ask: OrderRefundAskDTO?
    /// The same button would only be refused again: these words, and nothing to press but "Close".
    @State private var over: String?

    /// The second of two quick taps on the ticket's button was meant for that, not for the one in here.
    @State private var openedAt = Date()
    @Environment(\.dismiss) private var dismiss

    init(opened: BusinessOrderDTO, viewModel: BusinessOrdersViewModel) {
        self.opened = opened
        self.viewModel = viewModel
        // A live message's copy doesn't say what was refunded; the list's does, once it is read.
        let start = opened.refundedCentsSaid == nil ? viewModel.shown(opened) : opened
        _order = State(initialValue: start)
        _newest = State(initialValue: start)
        _ask = State(initialValue: opened.refundAsk)
        let asked = Self.askedPart(start, opened.refundAsk)
        _isPart = State(initialValue: !asked.isEmpty)
        _amount = State(initialValue: asked)
    }

    /// What a request is about, as it is typed, where that is less than what is left: they chose what was missing from a sealed order. The
    /// sheet starts with it. Empty for a request about the whole order.
    private static func askedPart(_ order: BusinessOrderDTO, _ ask: OrderRefundAskDTO?) -> String {
        guard order.delivery?.seal != nil, let cents = ask?.refund?.amountCents, cents > 0, cents < order.leftToRefund else { return "" }
        return String(format: "%d.%02d", cents / 100, cents % 100)
    }

    /// Typed or chosen by this person, not by the request.
    private var hasTyped: Bool {
        !note.isEmpty || !amount.isEmpty && amount != Self.askedPart(order, ask)
    }

    /// What has been refunded since, by somebody else or by the bank: what was picked or typed here counts no more.
    private var since: Int? {
        guard !isSending, waiting == nil, newest.refundedCents != order.refundedCents else { return nil }
        return newest.refundedCents - order.refundedCents
    }

    /// Nothing can be sent from here as it is.
    private var isStopped: Bool {
        since != nil || (over != nil && waiting == nil)
    }

    private var left: Int {
        order.leftToRefund
    }

    /// The most a part can be: what is left without the tip, which goes back only with all of it.
    private var partMost: Int {
        max(0, left - order.core.tipCents)
    }

    private var cents: Int? {
        BusinessMoneyFormat.cents(fromDollars: amount)
    }

    private var isTooMuch: Bool {
        isPart && (cents ?? 0) > partMost
    }

    /// Asked only of a refund that brings back all there is.
    private var reward: BusinessOrderDTO.RewardBack? {
        order.rewardBack.flatMap { !isPart || (cents ?? 0) >= $0.allBackCents ? $0 : nil }
    }

    private var canSend: Bool {
        waiting != nil || !isPart || cents.map { $0 > 0 && $0 <= partMost } ?? false
    }

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 540

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let note = order.returnedNote, !note.isEmpty {
                        StorefrontNotice(icon: .alertCircle, text: note, tone: .warning)
                            .accessibilityIdentifier("businessOrders.refund.returnedNote")
                    }
                    if let since {
                        changed(since)
                    } else if let over, waiting == nil {
                        StorefrontNotice(icon: .alertCircle, text: over, tone: .warning)
                            .accessibilityIdentifier("businessOrders.refund.over")
                    } else {
                        if order.refundedCents > 0, let before = order.refundedText {
                            Text("\(before) was already refunded.")
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        if let waiting { unfinished(waiting) } else { form }
                        if let error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
                    }
                    if waiting == nil, !isStopped {
                        Text(whereItGoes)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Refund \(order.orderNumber)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !isStopped {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(isSending) }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Group {
                    if isStopped {
                        stopped
                    } else {
                        DestructiveButton(title: title, isLoading: isSending, isEnabled: canSend) {
                            guard Date().timeIntervalSince(openedAt) > 0.5 else { return }
                            await send(waiting ?? attempt)
                        }
                        .accessibilityIdentifier("businessOrders.refund.send")
                    }
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
            }
        }
        .onAppear { waiting = BusinessRefundAttempts.waiting(order.id) }
        .closesOnceMoved(order, in: viewModel, isSending: isSending || waiting != nil || isStopped)
        .onChange(of: viewModel.shown(opened), initial: true) { _, now in note(now) }
        .onChange(of: since) { _, since in
            // What was typed goes with the form. A tap meant for the refund button doesn't start again.
            guard let since else { return }
            openedAt = Date()
            (amount, note, isPart, givesReward, error) = ("", "", false, true, nil)
            confirming = nil
            UIAccessibility.post(notification: .announcement, argument: reason ?? Self.changedWords(since))
        }
        .alert(
            confirming?.title ?? "",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            presenting: confirming
        ) { confirm in
            // The shop's own refund now, and a new one.
            Button(confirm.yes, role: .destructive) { Task { if let refused { await send(refused.anyway) } } }
            Button(confirm.no, role: .cancel) { dismiss() }
        } message: { confirm in
            if let line = confirm.line { Text(line) }
        }
        .keepsTypedWords(!isStopped && hasTyped, isBusy: isSending)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.refundSheet")
        .closesOnEscape("Cancel", enabled: !isSending && (isStopped || !hasTyped)) { dismiss() }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
    }

    /// "Start again" with the order as it is now, where something is left, and "Close".
    private var stopped: some View {
        VStack(spacing: Spacing.s2) {
            if since != nil, newest.leftToRefund > 0 {
                PrimaryButton(title: "Start again") {
                    guard Date().timeIntervalSince(openedAt) > 0.5 else { return }
                    order = newest
                    ask = newest.refundAsk
                    amount = Self.askedPart(newest, newest.refundAsk)
                    isPart = !amount.isEmpty
                    (over, reason) = (nil, nil)
                    openedAt = Date()
                }
                .accessibilityIdentifier("businessOrders.refund.startAgain")
            }
            GhostButton(title: "Close") { dismiss() }
                .accessibilityIdentifier("businessOrders.refund.close")
        }
    }

    private func changed(_ since: Int) -> some View {
        let left = newest.leftToRefund
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            StorefrontNotice(icon: .alertCircle, text: reason ?? Self.changedWords(since), tone: .warning)
            Text(left > 0 ? "\(BusinessMoneyFormat.money(left)) is left" : "Nothing is left to refund")
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
        }
        .accessibilityIdentifier("businessOrders.refund.changed")
    }

    /// Who did it isn't in the order.
    private static func changedWords(_ since: Int) -> String {
        since > 0 ? "\(BusinessMoneyFormat.money(since)) was refunded a moment ago" : "The refunds on this order changed a moment ago"
    }

    /// What goes out. It names the request that was on the ticket when its button was pressed: gone since, the shop is asked first.
    private var attempt: BusinessRefundAttempt {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return BusinessRefundAttempt(
            cents: isPart ? cents : nil,
            note: words.isEmpty ? nil : words,
            askId: ask?.refund?.askId,
            amount: BusinessMoneyFormat.money(isPart ? cents ?? 0 : left),
            refundedBefore: order.refundedCentsSaid ?? newest.refundedCentsSaid,
            givesRewardBack: reward?.canGive == true ? givesReward : nil
        )
    }

    private func send(_ attempt: BusinessRefundAttempt) async {
        guard !isSending else { return }
        let isRetry = waiting != nil
        isSending = true
        (error, isStillWaiting) = (nil, false)
        let outcome = await viewModel.refund(order, attempt)
        // Done, it closes as it is: its own refund isn't somebody else's.
        if outcome == .done { return dismiss() }
        note(viewModel.shown(opened))
        isSending = false
        waiting = BusinessRefundAttempts.waiting(order.id)
        // A part of it may have gone back all the same, onto a gift card: the server's words say so.
        switch outcome {
        case .done: break
        case let .refused(words): (error, reason) = (words, since == nil ? nil : words)
        case let .over(words): (over, reason) = (words, since == nil ? nil : words)
        case let .gone(confirm):
            refused = attempt
            confirming = confirm
        case .unsure:
            isStillWaiting = isRetry
            UIAccessibility.post(notification: .announcement, argument: isRetry ? Self.stillUnknown : Self.unknown(attempt.amount))
        }
    }

    private func note(_ now: BusinessOrderDTO) {
        if now.refundedCentsSaid != nil { newest = now }
    }

    private static func unknown(_ amount: String) -> String {
        "We don\u{2019}t know yet if your refund of \(amount) went through. Finish this one before you refund anything else."
    }

    private static let stillUnknown = "Still no answer. Try again in a moment."

    /// That it was tried stands first: at the largest text sizes what follows fills the page.
    @ViewBuilder
    private func unfinished(_ waiting: BusinessRefundAttempt) -> some View {
        if isStillWaiting {
            StorefrontNotice(icon: .alertCircle, text: Self.stillUnknown, tone: .error)
                .accessibilityIdentifier("businessOrders.refund.stillNoAnswer")
        }
        StorefrontNotice(icon: .alertCircle, text: Self.unknown(waiting.amount), tone: .warning)
            .accessibilityIdentifier("businessOrders.refund.unfinished")
    }

    @ViewBuilder private var form: some View {
        StorefrontChoiceRow(title: "All of it, \(BusinessMoneyFormat.money(left))", isOn: !isPart) { isPart = false }
            .accessibilityIdentifier("businessOrders.refund.all")
        StorefrontChoiceRow(title: "A part of it", isOn: isPart) { isPart = true }
            .disabled(partMost == 0 && !isPart)
            .opacity(partMost == 0 && !isPart ? 0.5 : 1)
            .accessibilityIdentifier("businessOrders.refund.part")
        if !isPart, let tip = tipText {
            tipLine(partMost == 0 ? "Only the \(tip) tip is left to go back." : "The \(tip) tip goes back too.")
        }
        if isPart {
            PantopusTextField(
                "Amount",
                text: $amount,
                placeholder: "5.00",
                state: isTooMuch ? .error(tooMuch) : .default,
                keyboardType: .decimalPad,
                identifier: "businessOrders.refund.amount",
                leadingText: "$"
            )
            if !isTooMuch {
                tipLine("Up to \(BusinessMoneyFormat.money(partMost))." + (tipText.map { " The \($0) tip stays with the business." } ?? ""))
            }
        }
        if let reward { RewardBackLine(reward: reward, givesReward: $givesReward, identifier: "businessOrders.refund.reward") }
        PantopusTextField(
            "Why? (optional)",
            text: $note,
            placeholder: "One item was missing",
            identifier: "businessOrders.refund.note"
        )
        if !isPart, let ends = ask?.refundNote {
            Text(ends)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("businessOrders.refund.endsOrder")
        }
        if let ends = endsDelivery {
            Text(ends)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("businessOrders.refund.endsDelivery")
        }
    }

    /// All that is left of one still to be brought, also typed as a part: it ends the order. What a gift card's part comes to only the
    /// server knows.
    private var endsDelivery: String? {
        let now = viewModel.shown(opened)
        guard !now.core.isPickup, now.status.isOpen, !isPart || cents != nil else { return nil }
        let isAll = !isPart || (cents ?? 0) >= left
        guard isAll || order.giftCard != nil else { return nil }
        return (isAll ? "This cancels the order." : "If nothing more can go back after this, it cancels the order.") +
            (now.toldToBringItBack ?? "")
    }

    private var whereItGoes: String {
        let who = order.customer.firstName
        // Once the gift card has all of its part back, the rest is the card's.
        guard let gift = order.giftCard, let paid = gift.appliedText, order.needsNoCard || gift.refundedCents < gift.appliedCents else {
            return "It goes back to \(who)'s card. Their bank can take a few days."
        }
        if order.needsNoCard { return "It goes back on \(who)'s gift card, which paid for this." }
        if let how = gift.refundText { return "A gift card paid \(paid) of this. \(how) Their bank can take a few days." }
        return "A gift card paid \(paid) of this. That goes back on it first, then to \(who)'s card. Their bank can take a few days."
    }

    private var title: String {
        if let waiting { return "Check and finish \(waiting.amount)" }
        let shown = isPart ? cents : left
        return shown.map { "Refund \(BusinessMoneyFormat.money($0))" } ?? "Refund"
    }
}

// MARK: - The tip, which goes back only with all of it

private extension BusinessOrderRefundSheet {
    var tipText: String? {
        order.core.tipCents > 0 ? BusinessMoneyFormat.money(order.core.tipCents) : nil
    }

    var tooMuch: String {
        let most = BusinessMoneyFormat.money(partMost)
        return tipText == nil ? "Only \(most) is left to refund."
            : "A part can be up to \(most). To give the tip back too, choose \u{201C}All of it\u{201D}."
    }

    func tipLine(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("businessOrders.refund.tip")
    }
}

private extension BusinessOrderDTO {
    var leftToRefund: Int {
        max(0, core.totalCents - core.refundedCents)
    }
}

/// "Give their $5 reward back too": with a refund of all that is left of an order they used a punch-card reward on. Its words
/// grow with the text size, which the shared checkbox's own label doesn't.
@MainActor
struct RewardBackLine: View {
    let reward: BusinessOrderDTO.RewardBack
    @Binding var givesReward: Bool
    let identifier: String

    private var isOn: Bool {
        reward.canGive && givesReward
    }

    var body: some View {
        Button { givesReward.toggle() } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                PlanCheckbox(isOn: isOn)
                    .opacity(reward.canGive ? 1 : 0.5)
                VStack(alignment: .leading, spacing: 2) {
                    Text(reward.title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(reward.canGive ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    Text(reward.text)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!reward.canGive)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(reward.title)
        .accessibilityValue(isOn ? "Checked" : "Not checked")
        .accessibilityHint(reward.text)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }
}
