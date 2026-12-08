//
//  QuoteDetailSheet.swift
//  Pantopus
//
//  The whole quote, one tap from its card (business Wave C): every line, the
//  sales tax, the total, the deposit and what is left, when, the note, and the
//  card's own buttons. The card draws at once; the lines follow.
//

import SwiftUI

/// A quote to show in full.
struct QuoteDetailTarget: Identifiable, Hashable {
    let id: String
}

struct QuoteDetailSheet: View {
    let quoteId: String
    let book: ChatQuoteBook
    @Binding var toast: ToastMessage?
    let onAction: @MainActor (BusinessQuoteAction, BusinessQuoteCardDTO) -> Void
    let onClose: @MainActor () -> Void

    @State private var detail: BusinessQuoteDetailResponse?
    @State private var error: String?

    private var card: BusinessQuoteCardDTO? {
        book.card(id: quoteId) ?? detail?.card
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let card {
                        panel { QuoteSummary(card: card, isFull: true) }
                    } else if error == nil {
                        Shimmer(height: 120, cornerRadius: Radii.lg)
                    }
                    if let detail {
                        panel { lines(detail) }
                        if let note = detail.note { words("Note", note) }
                        if let reason = detail.declineReason { words("Why they declined", reason) }
                    } else if let error {
                        failure(error)
                    } else {
                        Shimmer(height: 180, cornerRadius: Radii.lg)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Quote")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Done", action: onClose)
                        .accessibilityIdentifier("quoteDetail.done")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { actions }
            .overlay(alignment: .bottom) {
                if let toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s16)
                        .transition(.opacity)
                        .dismissToast(after: toast, minimum: 2) { self.toast = nil }
                }
            }
        }
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("quoteDetail")
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            detail = try await book.detail(quoteId)
        } catch {
            guard !Task.isCancelled else { return }
            self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't load this quote.")
        }
    }

    // MARK: - What it costs

    private func lines(_ detail: BusinessQuoteDetailResponse) -> some View {
        let card = card ?? detail.card
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(Array(detail.lines.enumerated()), id: \.offset) { _, line in
                QuoteAmountRow(
                    label: line.quantity > 1 ? "\(line.description) × \(line.quantity)" : line.description,
                    text: line.totalText ?? ""
                )
            }
            Divider()
            if let tax = detail.taxText, detail.taxCents > 0 {
                if let subtotal = detail.subtotalText { QuoteAmountRow(label: "Subtotal", text: subtotal, isQuiet: true) }
                QuoteAmountRow(label: "Sales tax", text: tax, isQuiet: true)
            }
            QuoteAmountRow(label: "Total", text: card.totalText, isTotal: true)
            if card.depositCents > 0, let deposit = card.depositText {
                QuoteAmountRow(label: depositLabel(card), text: deposit, isQuiet: true)
                // Once the final bill is out, what is left is the bill's own to say.
                if card.balanceCents > 0, card.balanceState == "not_billed", let balance = card.balanceText {
                    QuoteAmountRow(label: card.isCustomer ? "Balance later" : "Balance", text: balance, isQuiet: true)
                }
            }
        }
    }

    private func depositLabel(_ card: BusinessQuoteCardDTO) -> String {
        switch card.depositState {
        case "paid": "Deposit paid"
        case "refunded": "Deposit refunded"
        default: card.isCustomer ? "Deposit now" : "Deposit"
        }
    }

    private func words(_ title: String, _ text: String) -> some View {
        panel {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(title)
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                Text(text)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
        }
    }

    private func failure(_ message: String) -> some View {
        panel {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(message)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: "Try again") { await load() }
                    .accessibilityIdentifier("quoteDetail.retry")
            }
        }
    }

    private func panel(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
    }

    @ViewBuilder private var actions: some View {
        if let card, QuoteButtons.hasAny(card) {
            QuoteButtons(card: card, isBusy: book.busyQuoteId == card.id) { onAction($0, card) }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
                .background(alignment: .top) {
                    Theme.Color.appSurface
                        .overlay(alignment: .top) { Divider() }
                        .ignoresSafeArea(edges: .bottom)
                }
        }
    }
}

/// A label and its amount; large text puts the amount under the label.
struct QuoteAmountRow: View {
    let label: String
    let text: String
    var isTotal = false
    var isQuiet = false

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                name.frame(minWidth: 120, alignment: .leading)
                Spacer(minLength: Spacing.s2)
                amount
            }
            VStack(alignment: .leading, spacing: 2) {
                name
                amount
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var name: some View {
        Text(label)
            .scaledFont(isTotal ? 16 : 14.5, weight: isTotal ? .bold : .regular)
            .foregroundStyle(isQuiet ? Theme.Color.appTextSecondary : Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var amount: some View {
        Text(text)
            .scaledFont(isTotal ? 16 : 14.5, weight: isTotal ? .bold : .medium)
            .monospacedDigit()
            .foregroundStyle(isQuiet ? Theme.Color.appTextSecondary : Theme.Color.appText)
            .fixedSize()
    }
}
