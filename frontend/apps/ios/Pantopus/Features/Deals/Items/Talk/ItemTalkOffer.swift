//
//  ItemTalkOffer.swift
//  Pantopus
//
//  An offer for discussion about an item (`docs/product/deal-agent/12-eight-screens.html`, 34): the form of a real offer without a note
//  and "Offer open until", then what it says and comes to, and only there the button that sends it. Nothing is sold by it.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemTalkOfferModel: Identifiable {
    enum About: Equatable {
        /// The discussion it goes on in.
        case talk(String)
        /// The waiting offer a seller answers.
        case offer(String)
        /// A buyer's first one.
        case first
    }

    enum Page: Hashable {
        case preview
    }

    let listingId: String
    let about: About
    /// "Suggest a change to Alex".
    let heading: String
    /// Under it, for a first one.
    let line: String?
    /// What it answers: "On the table", "$370 total".
    let table: DealRowDTO?
    let form: ItemTermsModel
    var path: [Page] = []
    private(set) var preview: GigTalkPreview?
    private(set) var refusal: String?
    private(set) var isLooking = false
    private(set) var isSending = false
    /// The terms that were read back: what is sent is what was read.
    @ObservationIgnored private var read: ItemTerms?
    @ObservationIgnored private let opened: ItemTermsModel.Draft
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(
        listingId: String,
        about: About,
        form: ItemTalkForm,
        heading: String,
        line: String? = nil,
        table: DealRowDTO? = nil,
        isBuyer: Bool,
        api: APIClient = .shared
    ) {
        self.listingId = listingId
        self.about = about
        self.heading = heading
        self.line = line
        self.table = table
        self.api = api
        let terms = ItemTermsModel(choices: form.choices, terms: form.terms, mayBeAnyTime: false, isBuyer: isBuyer)
        self.form = terms
        opened = terms.draft
        terms.onChange = { [weak self] in self?.refusal = nil }
    }

    var isTouched: Bool {
        form.draft != opened
    }

    /// "See what changes". The words when the page behind it has moved on; nil otherwise.
    func look() async -> String? {
        guard !isLooking, !isSending else { return nil }
        refusal = NetworkMonitor.shared.isOnline ? form.problem : DealWords.offline
        guard refusal == nil else { return nil }
        isLooking = true
        defer { isLooking = false }
        let terms = form.terms()
        var body = GigTalkStepBody(itemTerms: terms)
        switch about {
        case let .talk(id): body.talkId = id
        case let .offer(id): body.offerId = id
        case .first: break
        }
        do {
            let seen: GigTalkPreview = try await api.request(GigTalkEndpoints.preview(on: .listing(listingId), body: body))
            preview = seen
            read = terms
            path = [.preview]
        } catch {
            if case APIError.clientError(409, _) = error { return DealWords.words(for: error) }
            // Nothing was sent, so nothing is said of that.
            refusal = DealWords.refused(error) == nil ? "We couldn\u{2019}t check this. Try again." : DealWords.words(for: error)
        }
        return nil
    }

    /// The offer as it was read. What came of it is the opener's to handle; a refusal goes back to the form.
    func send(_ out: (ItemTerms) async -> GigTalkSteps.Went) async {
        guard let read, !isSending else { return }
        isSending = true
        let went = await out(read)
        isSending = false
        guard let words = went.words, !went.isStale, went.other == nil else { return }
        if went.isRefused { path = [] }
        refusal = words
    }
}

struct ItemTalkOfferSheet: View {
    @State private var model: ItemTalkOfferModel
    private let onSend: (ItemTerms) async -> GigTalkSteps.Went
    /// The page behind it has moved on: it closes, and the words are said there.
    private let onStale: (String) -> Void
    private let onClose: () -> Void

    init(
        model: ItemTalkOfferModel,
        onSend: @escaping (ItemTerms) async -> GigTalkSteps.Went,
        onStale: @escaping (String) -> Void,
        onClose: @escaping () -> Void
    ) {
        _model = State(initialValue: model)
        self.onSend = onSend
        self.onStale = onStale
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            form
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: ItemTalkOfferModel.Page.self) { page in
                    ItemTalkOfferPreview(model: model, onSend: onSend, onClose: close)
                        .toolbar(.hidden, for: .navigationBar)
                        .pushedPage(page)
                }
        }
        .keepsTypedWords(model.isTouched, isBusy: model.isSending)
        .closesOnEscape(enabled: !model.isTouched && !model.isSending, perform: close)
        .cardIdealHeight(760)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityIdentifier("offer")
    }

    private func close() {
        guard !model.isSending else { return }
        Keyboard.close()
        onClose()
    }

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    private var form: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your offer", isBusy: model.isLooking, onClose: close)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealHeading(text: model.heading)
                    if let line = model.line { DealNote(text: line) }
                    if let table = model.table { DealRowGroup(rows: [table], identifier: "offer.table") }
                    ItemTermsFields(model: model.form, identifier: "offer")
                    DealNote(text: "This is for discussion. Nothing is sold.")
                    if let refusal = model.refusal {
                        DealCard(title: refusal, tone: .warning, identifier: "offer.refusal").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.path.isEmpty ? model.refusal : nil)
            .bringsSumsIntoSight()
            DealBottomBar(
                primary: DealAct(
                    title: "See what changes",
                    isEnabled: model.form.problem == nil && isOnline,
                    isBusy: model.isLooking,
                    identifier: "offer.look"
                ) {
                    Keyboard.close()
                    Task { if let words = await model.look() { onStale(words) } }
                },
                quiet: DealAct(title: "Not now", identifier: "offer.notNow", run: close),
                why: isOnline ? model.form.problem : DealWords.offline,
                isNextStep: isOnline
            )
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offer.form")
    }
}

/// What was read back, before it is sent.
private struct ItemTalkOfferPreview: View {
    let model: ItemTalkOfferModel
    let onSend: (ItemTerms) async -> GigTalkSteps.Went
    let onClose: () -> Void

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your offer", isBusy: model.isSending, onBack: { model.path = [] }, onClose: onClose)
            ScrollView {
                if let seen = model.preview {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        DealHeading(text: seen.title)
                        GigTalkOfferCard(by: "You, for discussion", offer: seen.offer, identifier: "offer.card")
                        if let words = DealTimes.note(zone: model.form.zone.identifier, place: "the item") { DealNote(text: words) }
                        if let money = seen.money { GigTalkMoneyRows(money: money) }
                        if let note = seen.note { DealNote(text: note) }
                        if let refusal = model.refusal {
                            DealCard(title: refusal, tone: .warning, identifier: "offer.refusal").id(RefusalInSight.place)
                        }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s2)
                    .padding(.bottom, Spacing.s6)
                }
            }
            .bringsRefusalIntoSight(model.path.isEmpty ? nil : model.refusal)
            DealBottomBar(
                primary: DealAct(
                    title: model.preview?.button ?? "Send",
                    isEnabled: isOnline,
                    isBusy: model.isSending,
                    identifier: "offer.send"
                ) { Task { await model.send(onSend) } },
                quiet: DealAct(title: "Edit offer", identifier: "offer.edit") { model.path = [] },
                why: isOnline ? model.preview?.turnsLine : DealWords.offline,
                isNextStep: isOnline
            )
        }
        .background(Theme.Color.appBg)
        // Swiped back while it is on its way, the form would stand there as if nothing was sent.
        .navigationBarBackButtonHidden(model.isSending)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offer.preview")
    }
}
