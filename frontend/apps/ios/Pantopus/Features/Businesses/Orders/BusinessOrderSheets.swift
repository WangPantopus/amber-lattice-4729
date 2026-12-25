//
//  BusinessOrderSheets.swift
//  Pantopus
//
//  Saying no to an order or calling one off, and giving money back (Wave D).
//

import SwiftUI

/// What can stand over the orders.
enum BusinessOrdersSheet: Identifiable {
    case decline(BusinessOrderDTO)
    case refund(BusinessOrderDTO)
    case declineRefund(BusinessOrderDTO)
    case stock
    case settings

    var id: String {
        switch self {
        case let .decline(order): "decline-\(order.id)"
        case let .refund(order): "refund-\(order.id)"
        case let .declineRefund(order): "declineRefund-\(order.id)"
        case .stock: "stock"
        case .settings: "settings"
        }
    }
}

/// Why, what to tell the customer, and which items to stop selling.
@MainActor
struct BusinessOrderDeclineSheet: View {
    let order: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var reason: BusinessOrderDeclineReason = .soldOut
    @State private var note = ""
    @State private var soldOut: Set<String> = []
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss

    /// Already accepted: it is called off, not declined.
    private var callsOff: Bool {
        order.status != .placed
    }

    private var items: [StorefrontOrderLineDTO] {
        var seen: Set<String> = []
        return order.items.filter { $0.catalogItemId.map { seen.insert($0).inserted } ?? false }
    }

    /// The iPad card's height at the default text size: the reasons, the note and the button, and a row for each item to
    /// stop selling. The same whichever reason is picked, so the card doesn't move while picking one.
    @ScaledMetric(relativeTo: .body) private var formHeight: CGFloat = 510
    @ScaledMetric(relativeTo: .body) private var itemsTitleHeight: CGFloat = 40
    @ScaledMetric(relativeTo: .body) private var itemHeight: CGFloat = 56

    private var cardHeight: CGFloat {
        items.isEmpty ? formHeight : formHeight + itemsTitleHeight + itemHeight * CGFloat(items.count)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text(money)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(spacing: Spacing.s2) {
                        ForEach(BusinessOrderDeclineReason.allCases, id: \.self) { choice in
                            StorefrontChoiceRow(title: Self.words(choice), isOn: reason == choice) { reason = choice }
                                .accessibilityIdentifier("businessOrders.decline.\(choice.rawValue)")
                        }
                    }
                    if reason == .soldOut, !items.isEmpty {
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Text("Stop selling")
                                .scaledFont(13, weight: .bold)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                            ForEach(items) { line in
                                let id = line.catalogItemId ?? ""
                                StorefrontChoiceRow(title: line.name, isOn: soldOut.contains(id), isCheckbox: true) {
                                    if soldOut.contains(id) { soldOut.remove(id) } else { soldOut.insert(id) }
                                }
                            }
                        }
                    }
                    PantopusTextField(
                        reason == .other ? "What happened?" : "Anything to add? (optional)",
                        text: $note,
                        placeholder: "The customer reads this",
                        identifier: "businessOrders.decline.note"
                    )
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(callsOff ? "Cancel \(order.orderNumber)" : "Decline \(order.orderNumber)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                DestructiveButton(
                    title: callsOff ? "Cancel order" : "Decline order",
                    isLoading: isSending,
                    isEnabled: reason != .other || !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ) {
                    isSending = true
                    _ = await viewModel.decline(order, reason: reason, note: note, soldOut: soldOut)
                    isSending = false
                    dismiss()
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("businessOrders.decline.send")
            }
        }
        .onAppear { if items.count == 1, let only = items.first?.catalogItemId { soldOut = [only] } }
        .keepsTypedWords(!note.isEmpty, isBusy: isSending)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.declineSheet")
        // No key declines or refunds an order: only the button does.
        .closesOnEscape("Back", enabled: !isSending && note.isEmpty) { dismiss() }
    }

    private var money: String {
        guard order.paymentMode == .prepaid else { return "\(order.customer.firstName) hasn't paid anything yet." }
        if callsOff { return "\(order.customer.firstName) gets all of \(order.totalText) back." }
        if order.needsNoCard { return "Nothing is taken from \(order.customer.firstName)." }
        return "The hold on \(order.customer.firstName)'s card is let go. Nothing is charged."
    }

    private static func words(_ reason: BusinessOrderDeclineReason) -> String {
        switch reason {
        case .soldOut: "Sold out"
        case .tooBusy: "Too busy right now"
        case .closingSoon: "Closing soon"
        case .other: "Something else"
        }
    }
}

/// All of it back, or a part.
@MainActor
struct BusinessOrderRefundSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var isPart = false
    @State private var amount = ""
    @State private var note = ""
    @State private var error: String?
    @State private var isSending = false
    /// A refund whose answer never came: it is finished before anything else goes back.
    @State private var waiting: BusinessRefundAttempt?
    /// "Maya took this back. Refund anyway?"
    @State private var confirming: StorefrontFailure.Confirm?
    /// What "Refund anyway" would send.
    @State private var refused: BusinessRefundAttempt?
    /// The amounts here are those of the order as it is now, not as it was when the sheet opened.
    private var order: BusinessOrderDTO {
        viewModel.shown(opened)
    }

    /// The second of two quick taps on the ticket's button was meant for that, not for the one in here.
    @State private var openedAt = Date()
    @Environment(\.dismiss) private var dismiss

    private var left: Int {
        max(0, order.totalCents - order.refundedCents)
    }

    private var cents: Int? {
        BusinessMoneyFormat.cents(fromDollars: amount)
    }

    private var canSend: Bool {
        if let waiting { return !isSomebodyElses(waiting) }
        return !isPart || cents.map { $0 > 0 && $0 <= left } ?? false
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
                    if order.refundedCents > 0, let before = order.refundedText {
                        Text("\(before) was already refunded.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    if let waiting { unfinished(waiting) } else { form }
                    if let error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
                    if waiting == nil {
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
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                DestructiveButton(title: title, isLoading: isSending, isEnabled: canSend) {
                    guard Date().timeIntervalSince(openedAt) > 0.5 else { return }
                    await send(waiting ?? attempt)
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("businessOrders.refund.send")
            }
        }
        .onAppear { waiting = BusinessRefundAttempts.waiting(order.id) }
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
        .keepsTypedWords(!amount.isEmpty || !note.isEmpty, isBusy: isSending)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.refundSheet")
        .closesOnEscape("Cancel", enabled: !isSending && amount.isEmpty && note.isEmpty) { dismiss() }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
    }

    /// What goes out. It names the request that was on the ticket when its button was pressed: gone since, the shop is asked first.
    private var attempt: BusinessRefundAttempt {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return BusinessRefundAttempt(
            cents: isPart ? cents : nil,
            note: words.isEmpty ? nil : words,
            askId: opened.refundAsk?.refund?.askId,
            amount: BusinessMoneyFormat.money(isPart ? cents ?? 0 : left),
            refundedBefore: order.refundedCents,
            by: PlansStoreReads.viewerId
        )
    }

    private func send(_ attempt: BusinessRefundAttempt) async {
        guard !isSending else { return }
        isSending = true
        error = nil
        let outcome = await viewModel.refund(order, attempt)
        isSending = false
        waiting = BusinessRefundAttempts.waiting(order.id)
        switch outcome {
        case .done: dismiss()
        case let .refused(words): error = words
        case let .gone(confirm):
            refused = attempt
            confirming = confirm
        case .unsure: UIAccessibility.post(notification: .announcement, argument: Self.unknown(attempt.amount))
        }
    }

    private static func unknown(_ amount: String) -> String {
        "We don\u{2019}t know yet if your refund of \(amount) went through. Finish this one before you refund anything else."
    }

    /// The server takes the same refund again only from the person who made it.
    private func isSomebodyElses(_ attempt: BusinessRefundAttempt) -> Bool {
        attempt.by != nil && attempt.by != PlansStoreReads.viewerId
    }

    private func unfinished(_ waiting: BusinessRefundAttempt) -> some View {
        let words = isSomebodyElses(waiting)
            ? "Someone else on this phone started a refund of \(waiting.amount), and it isn\u{2019}t known yet if it went through. "
            + "They have to finish it."
            : Self.unknown(waiting.amount)
        return StorefrontNotice(icon: .alertCircle, text: words, tone: .warning)
            .accessibilityIdentifier("businessOrders.refund.unfinished")
    }

    @ViewBuilder private var form: some View {
        StorefrontChoiceRow(title: "All of it, \(BusinessMoneyFormat.money(left))", isOn: !isPart) { isPart = false }
            .accessibilityIdentifier("businessOrders.refund.all")
        StorefrontChoiceRow(title: "A part of it", isOn: isPart) { isPart = true }
            .accessibilityIdentifier("businessOrders.refund.part")
        if isPart {
            PantopusTextField(
                "Amount",
                text: $amount,
                placeholder: "5.00",
                keyboardType: .decimalPad,
                identifier: "businessOrders.refund.amount",
                leadingText: "$"
            )
        }
        PantopusTextField(
            "Why? (optional)",
            text: $note,
            placeholder: "One item was missing",
            identifier: "businessOrders.refund.note"
        )
        if !isPart, let ends = opened.refundAsk?.refundNote {
            Text(ends)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("businessOrders.refund.endsOrder")
        }
    }

    private var whereItGoes: String {
        let who = order.customer.firstName
        // Once the gift card has all of its part back, the rest is the card's.
        guard let gift = order.giftCard, let paid = gift.appliedText, order.needsNoCard || gift.refundedCents < gift.appliedCents else {
            return "It goes back to \(who)'s card. Their bank can take a few days."
        }
        if order.needsNoCard { return "It goes back on \(who)'s gift card, which paid for this." }
        return "A gift card paid \(paid) of this. That goes back on it first, then to \(who)'s card. Their bank can take a few days."
    }

    private var title: String {
        if let waiting { return "Check and finish \(waiting.amount)" }
        let shown = isPart ? cents : left
        return shown.map { "Refund \(BusinessMoneyFormat.money($0))" } ?? "Refund"
    }
}

/// "We can't refund this", with a word the customer reads.
@MainActor
struct BusinessRefundDeclineSheet: View {
    let order: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var note = ""
    @State private var error: String?
    @State private var isSending = false
    @State private var openedAt = Date()
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 330

    private static let most = 200

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    PantopusTextField(
                        "Why not? (optional)",
                        text: $note,
                        placeholder: "\(order.customer.firstName) reads this",
                        identifier: "businessOrders.refundAsk.note"
                    )
                    .onChange(of: note) { _, now in if now.utf16.count > Self.most { note = now.studioCut(Self.most) } }
                    if let error { StorefrontNotice(icon: .alertCircle, text: error, tone: .error) }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("We can\u{2019}t refund this")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PrimaryButton(title: "Tell \(order.customer.firstName)", isLoading: isSending) {
                    // The second of two quick taps on the ticket's button was meant for that one.
                    guard Date().timeIntervalSince(openedAt) > 0.5 else { return }
                    isSending = true
                    error = await viewModel.declineRefund(order, note: note)
                    isSending = false
                    if error == nil { dismiss() }
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("businessOrders.refundAsk.sendNo")
            }
        }
        .keepsTypedWords(!note.isEmpty, isBusy: isSending)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.refundDeclineSheet")
        .closesOnEscape("Back", enabled: !isSending && note.isEmpty) { dismiss() }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
    }
}

/// One choice of a short list.
@MainActor
struct StorefrontChoiceRow: View {
    let title: String
    let isOn: Bool
    var isCheckbox = false
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(isOn ? .checkCircle : .circle, size: 18, color: isOn ? Theme.Color.business : Theme.Color.appTextMuted)
                Text(title)
                    .scaledFont(15, weight: isOn ? .semibold : .regular)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 48)
            .background(
                isOn ? Theme.Color.businessBg : Theme.Color.appSurface,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(isOn ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerCardHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint(isCheckbox ? "Can be picked along with others" : "")
    }
}
