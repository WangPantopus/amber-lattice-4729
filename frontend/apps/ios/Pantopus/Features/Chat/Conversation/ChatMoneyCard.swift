//
//  ChatMoneyCard.swift
//  Pantopus
//
//  An invoice's or a person's request's card in a conversation (money loop,
//  December 3, 2026). The server writes it as a `system` message and reads
//  its state live for the viewer; the card only shows what it says: who it is
//  from, what it is for, the amount, the state in the server's words, and
//  the buttons the server allows (Pay opens the existing pay screen; Decline,
//  Cancel and Refund ask first). Mirrors Android `ChatMoneyCard` (same tags).
//

import SwiftUI

struct ChatMoneyCardView: View {
    let row: ChatMoneyCardRow
    /// Pay, or the card body for the payer: the existing invoice pay screen.
    let onOpen: @MainActor (String) -> Void
    let onAction: @MainActor (ChatMoneyCardAction, String) -> Void
    /// "List your business": the create-business screen.
    let onListBusiness: @MainActor () -> Void

    @State private var confirming: ChatMoneyCardAction?
    @State private var closedOffer = false

    private var card: MoneyCardDTO {
        row.card
    }

    var body: some View {
        VStack(alignment: row.side == .outgoing ? .trailing : .leading, spacing: Spacing.s1) {
            cardBody
            if let stamp = row.stamp {
                Text(stamp)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.horizontal, Spacing.s1)
            }
        }
        .frame(maxWidth: .infinity, alignment: row.side == .outgoing ? .trailing : .leading)
        .padding(.vertical, Spacing.s1)
        .dialogsOpenFromScreen { confirmDialog($0, at: .screen) }
    }

    /// Asked before it is done: from the conversation on a phone, at its button on a big screen.
    private func confirmDialog(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog(
            confirming.map(confirmTitle) ?? "",
            isPresented: place.isPresented(confirming == nil ? nil : "its") { confirming = nil },
            titleVisibility: .visible
        ) {
            if let action = confirming {
                Button(confirmButton(action), role: .destructive) { onAction(action, card.invoiceId) }
                    .accessibilityIdentifier("chatMoneyCard.confirm.yes")
                Button("Keep it", role: .cancel) {}
            }
        }
    }

    private var cardBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // The payer opens it (the invoice pay screen); the sender's card is only read.
            if card.isPayer {
                Button { onOpen(card.invoiceId) } label: {
                    summary.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerRowHoverPastEdges(vertical: 6)
                .accessibilityIdentifier("chatMoneyCard.open")
            } else {
                summary
            }
            RefundNote(card.refundNote, size: 13)
            if card.actions.pay {
                Button { onOpen(card.invoiceId) } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.creditCard, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                        Text("Pay \(card.amountText)")
                            .font(.system(size: 14, weight: .semibold))
                    }
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity, minHeight: 40)
                    .background(Theme.Color.primarySolid, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: Radii.md)
                .disabled(row.isBusy)
                .accessibilityIdentifier("chatMoneyCard.pay")
            }
            if let action = secondaryAction {
                Button { confirming = action } label: {
                    HStack(spacing: Spacing.s2) {
                        if row.isBusy { ProgressView().controlSize(.small) }
                        Text(actionLabel(action))
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(action == .refund ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                    }
                    .frame(maxWidth: .infinity, minHeight: 36)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.md)
                .disabled(row.isBusy)
                .accessibilityIdentifier("chatMoneyCard.\(actionTag(action))")
                .dialogsOpenHere { confirmDialog($0, at: .itsButton) }
            }
            if card.offerBusiness, !closedOffer, !UserDefaults.standard.bool(forKey: closedOfferKey) {
                businessOffer
            }
        }
        .padding(Spacing.s3)
        .frame(width: 272, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .shadow(color: Theme.Color.appText.opacity(0.06), radius: 6, y: 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chatMoneyCard")
    }

    /// "List your business" (founder, December 8): the server offers it to a person paid by people twice who owns no
    /// business, on their newest payment; closing it once ends it on this phone for that person.
    private var businessOffer: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            HStack(alignment: .top, spacing: Spacing.s2) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("Do you do this for a living?")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Button(action: onListBusiness) {
                        Text("List your business")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.business)
                            .frame(minHeight: 28)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .pointerHighlightsWords()
                    .accessibilityIdentifier("chatMoneyCard.listBusiness")
                }
                Spacer(minLength: Spacing.s0)
                Button {
                    UserDefaults.standard.set(true, forKey: closedOfferKey)
                    closedOffer = true
                } label: {
                    Icon(.x, size: 15, color: Theme.Color.appTextMuted)
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Not now")
                .accessibilityIdentifier("chatMoneyCard.listBusinessClose")
            }
        }
    }

    /// Kept per person: whoever was paid (the one who asked, or whom a Pay went to).
    private var closedOfferKey: String {
        "pantopus.listBusinessOffer.closed.\((card.kind == "payment" ? card.to?.id : card.from?.id) ?? "")"
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(
                    .receiptText,
                    size: 15,
                    strokeWidth: 2.2,
                    color: card.kind == "invoice" ? Theme.Color.business : Theme.Color.primaryInk
                )
                .frame(width: 26, height: 26)
                .background(card.kind == "invoice" ? Theme.Color.businessBg : Theme.Color.primary50, in: Circle())
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
            }
            if let whatFor = card.whatFor?.trimmingCharacters(in: .whitespacesAndNewlines), !whatFor.isEmpty {
                Text(whatFor)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
            }
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(card.amountText)
                    .font(.system(size: 22, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("chatMoneyCard.amount")
                Spacer(minLength: Spacing.s2)
                StatusChip(card.refundNote == nil ? card.label : RefundNote.chip(card.label), variant: chipVariant, icon: chipIcon)
                    .accessibilityIdentifier("chatMoneyCard.status")
            }
        }
    }

    // MARK: - Words

    /// Who it is from or to, in the brief's words: a business sends an invoice, a person a request.
    private var title: String {
        let other = card.otherParty?.displayName ?? (card.kind == "invoice" ? "a business" : "someone")
        switch (card.kind, card.isPayer) {
        case ("invoice", true): return "Invoice from \(other)"
        case ("invoice", false): return "Invoice to \(other)"
        case ("payment", true): return "You paid \(other)"
        case ("payment", false): return "\(other) paid you"
        case (_, true): return "Request from \(other)"
        default: return "Request to \(other)"
        }
    }

    private var chipVariant: StatusChipVariant {
        switch card.state {
        case "to_pay": .warning
        case "paid": .success
        case "refunded", "partly_refunded": card.refundNote == nil ? .info : .neutral
        default: .neutral
        }
    }

    private var chipIcon: PantopusIcon {
        switch card.state {
        case "to_pay": .clock
        case "paid": .check
        case "refunded", "partly_refunded": .undo2
        default: .xCircle
        }
    }

    /// One quiet button below Pay: what the server allows this viewer.
    private var secondaryAction: ChatMoneyCardAction? {
        if card.actions.decline { return .decline }
        if card.actions.cancel { return .cancel }
        if card.actions.refund { return .refund }
        return nil
    }

    private func actionLabel(_ action: ChatMoneyCardAction) -> String {
        switch action {
        case .decline: "Decline"
        case .cancel: "Cancel request"
        case .refund: "Refund"
        }
    }

    private func actionTag(_ action: ChatMoneyCardAction) -> String {
        switch action {
        case .decline: "decline"
        case .cancel: "cancel"
        case .refund: "refund"
        }
    }

    private func confirmTitle(_ action: ChatMoneyCardAction) -> String {
        let other = card.otherParty?.displayName ?? "them"
        return switch action {
        case .decline: "Decline \(other)'s request for \(card.amountText)?"
        case .cancel: "Cancel your request for \(card.amountText)?"
        case .refund: "Refund \(card.amountText) to \(other)?"
        }
    }

    private func confirmButton(_ action: ChatMoneyCardAction) -> String {
        switch action {
        case .decline: "Decline"
        case .cancel: "Cancel request"
        case .refund: "Refund \(card.amountText)"
        }
    }
}
