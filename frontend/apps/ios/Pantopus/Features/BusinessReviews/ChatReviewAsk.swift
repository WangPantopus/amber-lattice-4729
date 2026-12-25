//
//  ChatReviewAsk.swift
//  Pantopus
//
//  "How was it?" in the conversation (business Wave C): once the newest bill
//  from a business is paid, the server is asked once whether it can be
//  reviewed, and if so five stars show under that card. A tap on a star opens
//  the review with that many. Nothing is asked in any other conversation.
//

import SwiftUI

/// The paid bill or finished quote a thread may ask about.
struct ChatReviewTarget: Hashable {
    let businessId: String
    let businessName: String
    /// The card, so a later one asks again.
    let cardId: String
    /// The quotes whose cards say they can be reviewed: one that becomes so asks again, whatever card is newest.
    var reviewable: [String] = []

    /// The newest bill, when the viewer has paid it; or a quote whose own card says it can be reviewed, whatever bills
    /// came after it.
    static func find(in rows: [ChatTimelineRow]) -> ChatReviewTarget? {
        guard var target = newest(in: rows) else { return nil }
        target.reviewable = rows.compactMap { row -> String? in
            guard case let .quoteCard(quote) = row, quote.card.actions.review else { return nil }
            return quote.card.id
        }
        return target
    }

    private static func newest(in rows: [ChatTimelineRow]) -> ChatReviewTarget? {
        var sawBill = false
        for row in rows.reversed() {
            switch row {
            case let .moneyCard(money) where money.card.kind == "invoice" && !sawBill:
                let card = money.card
                sawBill = true
                guard card.isPayer, card.state == "paid", let from = card.from, from.isBusiness, let id = from.id else { continue }
                return ChatReviewTarget(businessId: id, businessName: from.displayName, cardId: card.invoiceId)
            case let .quoteCard(quote) where quote.card.actions.review:
                guard let business = quote.card.business, let id = business.id else { continue }
                return ChatReviewTarget(businessId: id, businessName: business.displayName ?? "it", cardId: quote.card.id)
            default:
                continue
            }
        }
        return nil
    }
}

@Observable
@MainActor
final class ChatReviewPresenter {
    private(set) var asks: [EligibleReviewDTO] = []
    private var target: ChatReviewTarget?
    var writing: BusinessReviewModel?
    var toast: ToastMessage?

    func look(_ target: ChatReviewTarget?) async {
        guard target != self.target else { return }
        // The same business asked again (a quote's card now says it can be reviewed): the stars stay meanwhile.
        if target?.businessId != self.target?.businessId { asks = [] }
        self.target = target
        guard let target else { return }
        let eligible = await BusinessReviewAsk.read(businessId: target.businessId)
        guard !Task.isCancelled, target == self.target, let eligible else {
            // Left the thread before the answer, or it couldn't be read: ask again next time.
            if target == self.target { self.target = nil }
            return
        }
        asks = eligible
    }

    /// What can be reviewed under this card; nil draws no stars.
    func ask(about id: String) -> EligibleReviewDTO? {
        asks.first { $0.isAbout(id) }
    }

    /// The same, for a bill: only the newest one asks, so a chat with several paid bills has one row of stars.
    func ask(aboutBill id: String) -> EligibleReviewDTO? {
        target?.cardId == id ? ask(about: id) : nil
    }

    func write(_ ask: EligibleReviewDTO, stars: Int) {
        writing = BusinessReviewModel(ask: ask, businessName: target?.businessName ?? "it", rating: stars)
    }

    func closed(_ message: String?, posted: Bool) {
        writing = nil
        if posted || message != nil { asks = [] }
        if let message { toast = ToastMessage(text: message, kind: posted ? .success : .neutral) }
    }
}

/// "How was it?" and five stars, under the card it is about.
struct ChatReviewStars: View {
    let ask: EligibleReviewDTO
    let onStar: @MainActor (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("How was it?")
                .scaledFont(13.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 0) {
                ForEach(1...5, id: \.self) { value in
                    Button { onStar(value) } label: {
                        Icon(.star, size: 24, color: Theme.Color.star)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(value == 1 ? "1 star" : "\(value) stars")
                    .accessibilityHint("Opens your review")
                    .accessibilityIdentifier("chatReview.star.\(value)")
                }
            }
            .padding(.leading, -10)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.bottom, Spacing.s1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chatReview")
    }
}

struct ChatReviewSheets: ViewModifier {
    @Bindable var presenter: ChatReviewPresenter
    let target: ChatReviewTarget?

    func body(content: Content) -> some View {
        content
            .task(id: target) { await presenter.look(target) }
            .sheet(item: $presenter.writing) { model in
                BusinessReviewSheet(
                    model: model,
                    onPosted: { _ in presenter.closed("Thanks! Your review is posted.", posted: true) },
                    onClose: { presenter.closed($0, posted: false) }
                )
            }
            .overlay(alignment: .bottom) {
                if let toast = presenter.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s16)
                        .transition(.opacity)
                        .dismissToast(after: toast, minimum: 2) { presenter.toast = nil }
                }
            }
    }
}
