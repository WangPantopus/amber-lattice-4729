//
//  WaitingQuestions.swift
//  Pantopus
//
//  On a seller's own listing: what people want to know (`docs/product/deal-agent/12-eight-screens.html`, 29B). Each question once, with
//  how many wait for it, never who.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class WaitingQuestionsModel {
    private(set) var questions: [ItemQuestion] = []
    /// What Pantopus does with its offers, or nil where nothing can be set up.
    private(set) var inbox: ItemInbox?
    /// The page that answers them, over the listing.
    var answering: ItemQuestionsModel?
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// What can't be read isn't drawn: Needs you and the notice lead there too.
    func read(_ listing: ListingDTO?) async {
        guard let listing, listing.item != nil, DealItemsFlags.shared.isOn else {
            (questions, inbox) = ([], nil)
            return
        }
        // Something looked for isn't sold.
        if ItemDealsFlags.shared.isOn, !listing.isLookedFor {
            inbox = try? await api.request(ListingItemEndpoints.inbox(listingId: listing.id))
        }
        guard let page: ItemQuestions = try? await api.request(ListingItemEndpoints.questions(listingId: listing.id)) else { return }
        questions = page.questions
    }

    /// Something free has no minimum to keep.
    var offersToSell: Bool {
        guard ItemDealsFlags.shared.isOn, let inbox else { return false }
        if let deal = inbox.deal, deal.state != "over" { return true }
        return inbox.status == "active" && inbox.askingLine != nil
    }

    func answer(_ key: String?, listingId: String) {
        answering = ItemQuestionsModel(listingId: listingId, first: key)
    }
}

struct WaitingQuestions: View {
    let questions: [ItemQuestion]
    let onAnswer: (String) -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(Array(questions.enumerated()), id: \.element.id) { index, question in
                if index > 0 { PlaceRowDivider() }
                Button { onAnswer(question.key) } label: {
                    HStack(alignment: .center, spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(question.question)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(question.countLine)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                            .accessibilityHidden(true)
                    }
                    .padding(.vertical, Spacing.s3)
                    .contentShape(Rectangle())
                    .pointerTextRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("listing.question.\(question.key)")
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listing.questions")
    }
}

/// Reads them with the listing, and opens the page that answers them.
struct AnswersQuestions: ViewModifier {
    @Bindable var model: WaitingQuestionsModel
    let listing: ListingDTO?
    let isMine: Bool
    /// From a notice: the page that answers opens by itself, once.
    let opens: String??
    /// The listing says something else now.
    let onChanged: () -> Void
    @State private var hasOpened = false

    func body(content: Content) -> some View {
        content
            .task(id: isMine ? listing?.item : nil) {
                if let opens, !hasOpened, isMine, let listing {
                    hasOpened = true
                    model.answer(opens, listingId: listing.id)
                }
                await model.read(isMine ? listing : nil)
            }
            .sheet(item: $model.answering) { questions in
                ItemQuestionsSheet(
                    model: questions,
                    onChanged: {
                        onChanged()
                        Task { await model.read(listing) }
                    },
                    onClose: { model.answering = nil }
                )
            }
    }
}
