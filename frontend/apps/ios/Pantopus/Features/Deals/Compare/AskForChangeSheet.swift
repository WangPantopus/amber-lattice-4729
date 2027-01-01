//
//  AskForChangeSheet.swift
//  Pantopus
//
//  "Ask for a change" (`docs/product/deal-agent/03-seven-screens.html`, 14): a drafted counter-offer the poster reads,
//  changes and sends. Everything in it can be changed, the amount is empty without a fair basis for one, and the poster's
//  limit is never in it.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class AskForChangeModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    let gigId: String
    let bidId: String
    private(set) var stage = Stage.reading
    private(set) var draft: GigCounterDraftResponse?
    var chosen: Set<String> = []
    var amount = ""
    var message = ""
    private(set) var refusal: String?
    private(set) var isSending = false
    /// The amount shown is the drafted one, not the poster's.
    var isDraftedAmount: Bool {
        draft?.amountCents != nil && DealMoney.cents(typed: amount) == draft?.amountCents
    }

    @ObservationIgnored private let api: APIClient

    init(gigId: String, bidId: String, api: APIClient = .shared) {
        self.gigId = gigId
        self.bidId = bidId
        self.api = api
    }

    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            let answer: GigCounterDraftResponse = try await api.request(GigScopeEndpoints.counterDraft(gigId: gigId, bidId: bidId))
            draft = answer
            chosen = Set(answer.include.map(\.key))
            amount = DealMoney.typed(cents: answer.amountCents)
            message = answer.message ?? ""
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            stage = .unread(DealWords.reading(error))
        }
    }

    var cents: Int? {
        DealMoney.cents(typed: amount)
    }

    var isTouched: Bool {
        guard let draft, stage == .ready else { return false }
        return chosen != Set(draft.include.map(\.key)) || amount != DealMoney.typed(cents: draft.amountCents)
            || message != draft.message ?? ""
    }

    /// True once the server has it.
    func send() async -> Bool {
        guard let cents, let draft, !isSending else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isSending = true
        refusal = nil
        defer { isSending = false }
        let words = message.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let _: PlaceBidResponse = try await api.request(GigsEndpoints.counterBid(
                gigId: gigId,
                bidId: bidId,
                body: CounterBidBody(
                    amount: Double(cents) / 100,
                    message: words.isEmpty ? nil : words,
                    include: draft.include.map(\.key).filter(chosen.contains)
                )
            ))
            return true
        } catch {
            refusal = DealWords.words(for: error)
            return false
        }
    }
}

struct AskForChangeSheet: View {
    @State private var model: AskForChangeModel
    private let name: String
    private let bidLine: String
    /// The words to show once it was sent; nil when it was closed.
    private let onDone: (String?) -> Void

    init(gigId: String, bid: GigCompareBid, onDone: @escaping (String?) -> Void) {
        self.init(gigId: gigId, bidId: bid.id, name: bid.person.name, bidLine: bid.totalShort ?? bid.totalLine, onDone: onDone)
    }

    init(gigId: String, bidId: String, name: String, bidLine: String, onDone: @escaping (String?) -> Void) {
        _model = State(initialValue: AskForChangeModel(gigId: gigId, bidId: bidId))
        self.name = name.split(separator: " ").first.map(String.init) ?? name
        self.bidLine = bidLine
        self.onDone = onDone
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Ask for a change", isBusy: model.isSending) { onDone(nil) }
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton()
                    case let .unread(words): DealUnread(words: words) { await model.read() }
                    case .ready: if let draft = model.draft { form(draft) }
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.refusal)
            if model.stage == .ready { buttons }
        }
        .background(Theme.Color.appBg)
        .task { await model.read() }
        .keepsTypedWords(model.isTouched, isBusy: model.isSending)
        .closesOnEscape(enabled: !model.isTouched && !model.isSending) { onDone(nil) }
        .cardIdealHeight(720)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("askForChange")
    }

    private func form(_ draft: GigCounterDraftResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: draft.title)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "\(name)\u{2019}s bid", value: draft.bidLine ?? bidLine, identifier: "askForChange.bid")
            }
            if !draft.include.isEmpty {
                DealOverline(text: "Ask \(name) to add")
                ForEach(draft.include) { item in
                    DealCard(title: item.label, isChosen: model.chosen.contains(item.key), identifier: "askForChange.\(item.key)") {
                        model.chosen.formSymmetricDifference([item.key])
                    }
                }
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealAmountRow(
                    label: model.amount.isEmpty ? "What would you pay in total?" : "You\u{2019}d pay in total",
                    placeholder: "$",
                    text: $model.amount,
                    isStrong: true,
                    identifier: "askForChange.amount"
                )
            }
            if let note = amountNote(draft) { DealNote(text: note).accessibilityIdentifier("askForChange.amountNote") }
            DealOverline(text: "Message")
            TextField("", text: $model.message, prompt: Text("Say what you\u{2019}d like"), axis: .vertical)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2...8)
                .padding(.vertical, 2)
                .typesInFieldOnTap()
                .dealBox()
                .accessibilityLabel("Message")
                .accessibilityIdentifier("askForChange.message")
            let after = [draft.after, draft.expiresLine].compactMap(\.self).joined(separator: " ")
            if !after.isEmpty { DealNote(text: after) }
            if let words = model.refusal {
                DealCard(title: words, tone: .warning, identifier: "askForChange.refusal").id(RefusalInSight.place)
            }
        }
    }

    /// Whose amount it is, then what is typical.
    private func amountNote(_ draft: GigCounterDraftResponse) -> String? {
        let whose = model.cents == nil ? nil : model.isDraftedAmount ? "I suggested this." : "You typed this."
        let words = [whose, draft.amountNote].compactMap(\.self).joined(separator: " ")
        return words.isEmpty ? nil : words
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: model.cents.map { "Send \(DealMoney.text(cents: $0)) to \(name)" } ?? model.draft?.button ?? "Send",
                isEnabled: model.cents != nil && NetworkMonitor.shared.isOnline,
                isBusy: model.isSending,
                identifier: "askForChange.send"
            ) {
                Keyboard.close()
                Task { if await model.send() { onDone("Sent to \(name).") } }
            },
            quiet: DealAct(title: "Not now", identifier: "askForChange.notNow") { onDone(nil) },
            why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline
        )
    }
}
