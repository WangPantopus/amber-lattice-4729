//
//  PrivateFacts.swift
//  Pantopus
//
//  What the owner of a private thing confirmed about it, on its own page (`docs/product/deal-agent/08-private-matches-contract.md`,
//  section 6): the details, what isn't said, and the owner's questions. Only people it fits read any of it, and nobody, its owner
//  neither, is told how many want to know. It never becomes public.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class PrivateFactsModel {
    let ref: ItemRef
    private(set) var block: ListingItemBlock?
    private(set) var questions: [ItemQuestion] = []
    /// The page that answers one, and the sheet that changes the facts.
    var answering: ItemQuestionsModel?
    var editing: PrivateFactsEditing?
    let asking = ItemAskModel()
    @ObservationIgnored private let api: APIClient

    init(dispatchId: String, api: APIClient = .shared) {
        ref = .privately(dispatchId)
        self.api = api
    }

    /// What can't be read isn't drawn: the thing's own page stands without it.
    func read(isMine: Bool) async {
        do {
            block = try await api.request(ListingItemEndpoints.item(listingId: ref.address))
        } catch {
            if case APIError.notFound = error { await DealPrivateFlags.shared.recheck() }
            return
        }
        let endpoint = ListingItemEndpoints.questions(listingId: ref.address)
        guard isMine, let page: ItemQuestions = try? await api.request(endpoint) else { return }
        questions = page.questions
    }
}

struct PrivateFactsEditing: Identifiable {
    let id = UUID()
    let ref: ItemRef
    let category: String
    let block: ListingItemBlock
}

struct PrivateFacts: View {
    let isMine: Bool
    let category: String?
    @State private var model: PrivateFactsModel
    @Environment(\.scenePhase) private var scenePhase

    init(dispatchId: String, isMine: Bool, category: String?) {
        self.isMine = isMine
        self.category = category
        _model = State(initialValue: PrivateFactsModel(dispatchId: dispatchId))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if isMine, !model.questions.isEmpty {
                WaitingQuestions(questions: model.questions) {
                    model.answering = ItemQuestionsModel(listingId: model.ref.address, first: $0)
                }
                // Its own margins are a listing page's.
                .padding(.horizontal, -Spacing.s5)
                .padding(.top, -Spacing.s4)
            }
            if let block = model.block, isMine || !block.facts.isEmpty || !block.missing.isEmpty { details(block) }
        }
        .task { await model.read(isMine: isMine) }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read(isMine: isMine) } } }
        .sheet(item: $model.answering) { questions in
            ItemQuestionsSheet(
                model: questions,
                onChanged: { Task { await model.read(isMine: isMine) } },
                onClose: { model.answering = nil }
            )
        }
        .sheet(item: $model.editing) { editing in
            PrivateFactsSheet(
                editing: editing,
                onSaved: {
                    model.editing = nil
                    Task { await model.read(isMine: isMine) }
                },
                onClose: { model.editing = nil }
            )
        }
    }

    private func details(_ block: ListingItemBlock) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !block.facts.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    DealOverline(text: "Confirmed details")
                    ForEach(block.facts) { DealCheckLine(text: $0.text) }
                    if let note = block.factsNote { DealNote(text: note) }
                }
            }
            if isMine {
                if let category, block.kind != nil || !block.missing.isEmpty {
                    DealQuietButton(act: DealAct(
                        title: block.facts.isEmpty ? "Add details" : "Change details", identifier: "private.changeFacts"
                    ) { model.editing = PrivateFactsEditing(ref: model.ref, category: category, block: block) })
                }
            } else if block.canAsk == true && !block.missing.isEmpty || block.missing.contains(where: { $0.asked != nil }) {
                ItemAskSection(block: block, listingId: model.ref.address, who: "owner", model: model.asking) {
                    await model.read(isMine: isMine)
                }
                DealNote(text: "They read the question, never who asked.")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("private.facts")
    }
}

/// "Change details": the facts alone. What a correction ends is read before it is saved.
struct PrivateFactsSheet: View {
    let editing: PrivateFactsEditing
    let onSaved: () -> Void
    let onClose: () -> Void
    @State private var model: ListingItemModel
    @State private var start: ListingItemDraft
    @State private var refusal: String?
    @State private var isSaving = false
    @State private var asksFirst = false

    init(editing: PrivateFactsEditing, onSaved: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.editing = editing
        self.onSaved = onSaved
        self.onClose = onClose
        let model = ListingItemModel()
        model.open(editing.block, category: editing.category)
        _model = State(initialValue: model)
        _start = State(initialValue: model.draft)
    }

    private var isTouched: Bool {
        model.draft != start
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Details", isBusy: isSaving, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    if model.list == nil, !model.isUnread { DealSkeleton(rows: 4) } else { ListingFactFields(model: model) }
                    DealNote(text: "Only people it fits see this. It stays a private match.")
                    if let line = editing.block.endsLine {
                        DealCard(title: line, tone: .warning, identifier: "privateFacts.ends")
                    }
                    if let refusal {
                        DealCard(title: refusal, tone: .warning, identifier: "privateFacts.refusal").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(refusal)
            .bringsProblemIntoSight(model.stoppedAt)
            DealBottomBar(primary: DealAct(
                title: "Save",
                isEnabled: isTouched && NetworkMonitor.shared.isOnline,
                isBusy: isSaving,
                identifier: "privateFacts.save"
            ) {
                Keyboard.close()
                guard model.check(isTrying: true) else { return }
                if editing.block.endsLine != nil, model.isCorrection { asksFirst = true } else { save() }
            })
        }
        .background(Theme.Color.appBg)
        .task(id: model.draft.kind) { await model.read(category: editing.category, words: editing.block.kindLabel ?? "") }
        .alert("Save this correction?", isPresented: $asksFirst) {
            Button("Save") { save() }
            Button("Not now", role: .cancel) {}
        } message: { Text(editing.block.endsLine ?? "") }
        .keepsTypedWords(isTouched, isBusy: isSaving)
        .closesOnEscape(enabled: !isTouched && !isSaving, perform: onClose)
        .cardIdealHeight(640)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("privateFacts")
    }

    private func save() {
        guard let body = model.privateBody, !isSaving else { return }
        refusal = nil
        isSaving = true
        Task {
            defer { isSaving = false }
            do {
                let _: ListingItemBlock = try await APIClient.shared.request(
                    ListingItemEndpoints.savePrivate(id: editing.ref.id, body: body)
                )
                onSaved()
            } catch {
                refusal = DealWords.words(for: error)
            }
        }
    }
}
