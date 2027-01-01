//
//  QuoteDetailSheet.swift
//  Pantopus
//
//  The whole quote, one tap from its card (business Wave C): every line, the
//  sales tax, the total, the deposit and what is left, when, the note, and the
//  card's own buttons. The card draws at once; the lines follow. A sheet on a
//  phone; where a conversation has room beside it, a panel at its side, so
//  what was said stays in view and the reply can be typed.
//

import SwiftUI

/// A quote to show in full.
struct QuoteDetailTarget: Identifiable, Hashable {
    let id: String
}

struct QuoteDetailSheet: View {
    let quoteId: String
    /// Beside the conversation, where the bar of a sheet would be a second one in the screen's own stack.
    var inPanel = false
    let book: ChatQuoteBook
    @Binding var toast: ToastMessage?
    /// Whether another visit can be asked for, or quoted, from here (`QuoteNextVisit`).
    let offersNextVisit: Bool
    let onAction: @MainActor (BusinessQuoteAction, BusinessQuoteCardDTO) -> Void
    let onClose: @MainActor () -> Void

    @State private var detail: BusinessQuoteDetailResponse?
    @State private var error: String?

    private var card: BusinessQuoteCardDTO? {
        book.card(id: quoteId) ?? detail?.card
    }

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640

    var body: some View {
        Group {
            // The same for as long as it is open.
            if inPanel {
                VStack(spacing: Spacing.s0) {
                    panelBar
                    page
                }
            } else {
                NavigationStack {
                    page
                        .navigationTitle("Quote")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .topBarLeading) {
                                Button("Done", action: onClose)
                                    .accessibilityIdentifier("quoteDetail.done")
                            }
                        }
                }
                .frame(idealHeight: cardHeight)
                .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
                .closesOnEscape("Done", perform: onClose)
            }
        }
        .accessibilityIdentifier("quoteDetail")
        // Read again when the card changes (a deposit paid, accepted elsewhere): what is owed goes with it.
        .task(id: card) {
            if detail == nil || detail?.card != card { await load() }
        }
    }

    private var page: some View {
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
                    nextVisit(detail)
                } else if let error {
                    failure(error)
                } else {
                    Shimmer(height: 180, cornerRadius: Radii.lg)
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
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

    /// The panel's own title and Close, as the conversation's details have.
    private var panelBar: some View {
        HStack {
            Text("Quote")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .titlesPanel()
            Spacer(minLength: Spacing.s0)
            Button { onClose() } label: {
                Icon(.x, size: 16, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("quoteDetail.done")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s4)
        .padding(.bottom, Spacing.s2)
        .background(Theme.Color.appSurface)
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

    /// The card is drawn before the note is: Accept waits for it, and one that has only now appeared is there to read.
    private func termsAreRead() async -> Bool {
        if detail != nil { return true }
        await load()
        return detail.map { ($0.note ?? "").isEmpty } ?? false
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
            if detail.rows.isEmpty {
                QuoteAmountRow(label: "Total", text: card.totalText, isTotal: true)
            }
            ForEach(detail.rows) { row in
                QuoteAmountRow(label: row.label, text: row.text, isTotal: row.key == "total", isQuiet: row.key != "total")
            }
        }
    }

    @ViewBuilder private func nextVisit(_ detail: BusinessQuoteDetailResponse) -> some View {
        let card = card ?? detail.card
        if card.state == "done", let note = detail.note, let offer = QuoteRepeatOffer(note: note) {
            panel {
                QuoteNextVisit(card: card, offer: offer, isOffered: offersNextVisit, onAction: { onAction($0, card) }, note: note)
            }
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
        let problem = book.problem(for: quoteId)
        if let card, QuoteButtons.hasAny(card, problem: problem) {
            QuoteButtons(
                card: card,
                isBusy: book.busyQuoteId == card.id,
                problem: problem,
                termsAreRead: { await termsAreRead() },
                onAction: { onAction($0, card) }
            )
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
