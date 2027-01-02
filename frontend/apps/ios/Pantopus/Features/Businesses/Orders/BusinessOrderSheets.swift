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
    /// A return: saying no to it, and what came back with its refund.
    case declineReturn(BusinessOrderDTO)
    case returnCameBack(BusinessOrderDTO)
    /// One the shop brings: who left with it or has it now, and what isn't in it.
    case deliveryPeople(BusinessOrderDTO)
    case leaveOut(BusinessOrderDTO)
    /// One the shop ships: who carries it as it leaves, its number put right, and why it came back.
    case ship(BusinessOrderDTO)
    case trackingNumber(BusinessOrderDTO)
    case cameBack(BusinessOrderDTO)
    /// It was left at the door: the camera opens at once.
    case doorPhoto(BusinessOrderDTO)
    /// What was packed, and its seal.
    case seal(BusinessOrderDTO)
    case stock
    case orderable
    case settings

    var id: String {
        switch self {
        case let .decline(order): "decline-\(order.id)"
        case let .refund(order): "refund-\(order.id)"
        case let .declineRefund(order): "declineRefund-\(order.id)"
        case let .declineReturn(order): "declineReturn-\(order.id)"
        case let .returnCameBack(order): "returnCameBack-\(order.id)"
        case let .deliveryPeople(order): "deliveryPeople-\(order.id)"
        case let .leaveOut(order): "leaveOut-\(order.id)"
        case let .ship(order): "ship-\(order.id)"
        case let .trackingNumber(order): "trackingNumber-\(order.id)"
        case let .cameBack(order): "cameBack-\(order.id)"
        case let .doorPhoto(order): "doorPhoto-\(order.id)"
        case let .seal(order): "seal-\(order.id)"
        case .stock: "stock"
        case .orderable: "orderable"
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
                    Text(money + (viewModel.shown(order).toldToBringItBack ?? ""))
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
                    // Sending until it is gone: its own change isn't somebody else's.
                    dismiss()
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("businessOrders.decline.send")
            }
        }
        .onAppear { if items.count == 1, let only = items.first?.catalogItemId { soldOut = [only] } }
        .closesOnceMoved(order, in: viewModel, isSending: isSending)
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
        if callsOff, order.refundedCents > 0, !order.core.isPickup {
            return "\(order.customer.firstName) gets the rest back, \(BusinessMoneyFormat.money(order.totalCents - order.refundedCents))."
        }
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
    /// A smaller line under it: "You buy the postage".
    var line: String?
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(isOn ? .checkCircle : .circle, size: 18, color: isOn ? Theme.Color.business : Theme.Color.appTextMuted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(15, weight: isOn ? .semibold : .regular)
                        .foregroundStyle(Theme.Color.appText)
                    if let line {
                        Text(verbatim: line)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, line == nil ? Spacing.s0 : Spacing.s2)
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
