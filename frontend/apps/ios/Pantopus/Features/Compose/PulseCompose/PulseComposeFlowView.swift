//
//  PulseComposeFlowView.swift
//  Pantopus
//
//  Three-step Pulse post composer: target → purpose → draft. While the new
//  Pulse is on, its + and "Post" in Create or ask open it on the words
//  instead (`PulseComposeViewModel+Short`).
//  Edit mode skips straight to the draft step, and so does "Repost with
//  your words" (PULSEREPOST contract §8), on a Connections draft with the
//  quoted post under the text box; its "Change" goes back to the first step.
//

import SwiftUI

private enum PulseComposeFlowStep: Equatable {
    case targetPicker
    case purposePicker(PulsePostingTarget)
    case draft(PulsePostingTarget, PulseComposePurpose?)
    /// The new Pulse's Post: the words first, with who sees it, its kind and the place beside them.
    case words
}

/// Where a composer is in its flow, and its draft. A screen that a fold or a
/// turn of the iPhone Duo rebuilds keeps one per open composer (the Nearby
/// tab's Pulse and Messages show the composer beside the feed or the list
/// open, alone closed): the rebuilt composer carries on at the same step with
/// the same draft, photos included, instead of starting over.
@Observable
@MainActor
public final class PulseComposeSession {
    fileprivate var step: PulseComposeFlowStep
    /// The draft step's form, for the target and purpose it was made for.
    @ObservationIgnored private var draft: (step: PulseComposeFlowStep, model: PulseComposeViewModel)?
    /// The first step's homes, read once per visit to it: a screen rebuilt by a fold or a turn shows them again.
    @ObservationIgnored private var targetPicker: PulsePostTargetPickerViewModel?

    /// - Parameters:
    ///   - editing: The composer edits a saved post, which opens on its draft.
    ///   - quoting: "Repost with your words": it opens on a Connections draft, what Repost reaches.
    ///   - onWords: It opens on the words, as the new Pulse's + does, without the switch to a Moment.
    public init(editing: Bool = false, quoting: Bool = false, onWords: Bool = false) {
        step = editing || quoting ? .draft(.connections, nil) : onWords ? .words : .targetPicker
    }

    /// Opened from the new Pulse's + (Moment | Post, `ReinventedCreateSwitch`): what the Studio held when the person
    /// chose Post (nothing, after a long press on +). The composer shows the switch back to the Studio.
    private(set) var studioDraft: ReinventedPostDraft?

    /// Starts on the words, with what the Studio handed over. One written under the made-up name keeps the steps, whose
    /// form names who it is posted as.
    func start(with draft: ReinventedPostDraft) {
        studioDraft = draft
        if !draft.underMadeUpName {
            step = .words
        } else if draft.toConnections {
            step = .draft(.connections, nil)
        }
    }

    /// What the composer holds now, for "Moment" to take to the Studio: the draft step's words and pictures, or what
    /// the Studio handed over while no draft was made yet.
    fileprivate var heldForStudio: ReinventedPostDraft? {
        guard var held = studioDraft else { return nil }
        if let model = draft?.model {
            held.body = model.fields[.body]?.value ?? ""
            held.photos = model.photos
            held.toConnections = model.postingTarget?.isNetworkTarget == true
        }
        return held
    }

    /// The composer is gone from the screen for good. Posted, or gone on as a Moment, that counts for nothing here.
    func closed() {
        let at: ReinventedMaking.Step = switch step {
        case .targetPicker: .place
        case .purposePicker: .purpose
        case .draft, .words: .form
        }
        studioDraft?.making?.closed(at: at)
    }

    /// Something is written or picked in it that its own ✕ asks about, also while "Change" on a quote shows the first step.
    var holdsChanges: Bool {
        draft?.model.isDirty == true
    }

    /// The post is going out: "Moment" waits. Taken then, the composer closed over a send that went on behind it, and
    /// the Studio offered the same picture and words again.
    fileprivate var isSending: Bool {
        draft?.model.isSubmitting == true
    }

    /// Whether "Moment" would leave something behind. The Studio takes the first picture and as many words as a Moment
    /// carries: a title, more attachments, a picked place, what was placed on the first photo and longer words stay
    /// here, and go with the composer.
    fileprivate var momentLeavesBehind: Bool {
        guard let held = heldForStudio else { return false }
        let taken = held.forStudio
        let words = held.body.trimmingCharacters(in: .whitespacesAndNewlines).count
        let carried = taken == nil ? MomentsComposerModel.textLimit : MomentsComposerModel.captionLimit
        guard held.photos.count <= (taken == nil ? 0 : 1), words <= carried else { return true }
        guard let model = draft?.model else { return held.place != nil }
        let title = model.fields[.title]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return !title.isEmpty || model.selectedPlaceTag != nil || model.postLayers?.bar(several: false).any == true
    }

    /// Closed for good, discarded or gone on as a Moment: nothing is left to bring back.
    fileprivate func dropUnsent() {
        if draft?.model.keepsUnsent == true { PulseUnsentPostStore.clear() }
    }

    /// "Moment" was taken: what the bar placed on the first photo goes with the draft, as on ✕.
    fileprivate func dropPostLayers() {
        draft?.model.postLayers?.drop()
    }

    /// The draft for this step: the one made earlier, or a new one (`make` gets the one it replaces).
    fileprivate func draftModel(
        for step: PulseComposeFlowStep,
        make: (PulseComposeViewModel?) -> PulseComposeViewModel
    ) -> PulseComposeViewModel {
        if let draft, draft.step == step { return draft.model }
        let model = make(draft?.model)
        draft = (step, model)
        return model
    }

    /// Back from the first step to the draft it was opened from ("Change" on a quote), as it was.
    fileprivate func returnToDraft() {
        guard let draft else { return }
        leaveTargetPicker()
        step = draft.step
    }

    /// The first step's homes for this visit: the ones read earlier, or new ones.
    fileprivate func targetPickerModel() -> PulsePostTargetPickerViewModel {
        if let targetPicker { return targetPicker }
        let model = PulsePostTargetPickerViewModel()
        targetPicker = model
        return model
    }

    /// Leaving the first step: coming back to it reads the homes again, as before.
    fileprivate func leaveTargetPicker() {
        targetPicker = nil
    }

    /// A fold or a turn moved the composer to the tab's other layout: its rebuilt screens read nothing again.
    func screensMoved() {
        draft?.model.screens.screensMoved()
        targetPicker?.screens.screensMoved()
    }
}

/// Entry point for creating a new Pulse post. Wraps the RN mobile flow.
public struct PulseComposeFlowView: View {
    /// This composer's own session, unless the caller keeps one (`session`).
    @State private var ownSession: PulseComposeSession
    private let session: PulseComposeSession?

    private let prefillFeedIntent: PulseIntent?
    private let editingPostId: String?
    /// Set when entered from a gig detail's "Share to feed" — the picker
    /// drops the Connections card and the purpose is fixed to Local
    /// Update, matching RN (`gig/[id].tsx:540-542,1474-1481`).
    private let taskShare: PulseTaskShare?
    /// A Pantopus AI post draft's headline, seeded into the draft title.
    private let prefillTitle: String?
    /// Sports-lane starter prompt text seeded into the draft body.
    private let prefillBody: String?
    /// A Pantopus AI post card: its type picks the form, and every field it
    /// carries (event times and place, a deal's end, lost or found, the
    /// Heads Up kind) starts filled in.
    private let prefillDraft: PulseComposeDraft?
    /// Photos the draft starts with: Today's sky, shared from under the sun card.
    private let prefillPhotos: [PulseComposePhoto]
    /// "Repost with your words": the post shown under the text box and sent as `quotedPostId`.
    private let quoting: PulseComposeQuote?
    /// The first two steps' title: a quote keeps its own through "Change".
    private var flowTitle: String {
        quoting == nil ? "New post" : "Repost with your words"
    }

    private let onCancel: @MainActor () -> Void
    private let onPosted: @MainActor (String?) -> Void
    /// "Moment" on the Moment | Post bar would leave part of the post behind: it asks first.
    @State private var asksMomentSwitch = false

    public init(
        prefillFeedIntent: PulseIntent? = nil,
        editingPostId: String? = nil,
        taskShare: PulseTaskShare? = nil,
        prefillTitle: String? = nil,
        prefillBody: String? = nil,
        prefillDraft: PulseComposeDraft? = nil,
        prefillPhotos: [PulseComposePhoto] = [],
        quoting: PulseComposeQuote? = nil,
        opensOnWords: Bool = false,
        session: PulseComposeSession? = nil,
        onCancel: @escaping @MainActor () -> Void = {},
        onPosted: @escaping @MainActor (String?) -> Void = { _ in }
    ) {
        _ownSession = State(initialValue: PulseComposeSession(
            editing: editingPostId != nil,
            quoting: quoting != nil && editingPostId == nil,
            onWords: opensOnWords
        ))
        self.session = session
        self.prefillFeedIntent = prefillFeedIntent
        self.editingPostId = editingPostId
        self.taskShare = taskShare
        self.prefillTitle = prefillTitle
        self.prefillBody = prefillBody
        self.prefillDraft = prefillDraft
        self.prefillPhotos = prefillPhotos
        self.quoting = editingPostId == nil ? quoting : nil
        self.onCancel = onCancel
        self.onPosted = onPosted
    }

    private var current: PulseComposeSession {
        session ?? ownSession
    }

    public var body: some View {
        steps
            .background(Theme.Color.appBg)
            .accessibilityIdentifier("pulseComposeFlow")
            // Its steps keep their Back when a page open beside a list ("Share to the feed" on a task) shows it over itself.
            .environment(\.isOpenedBesideList, false)
    }

    private var steps: some View {
        Group {
            switch current.step {
            case .targetPicker:
                PulsePostTargetPickerView(
                    viewModel: current.targetPickerModel(),
                    onSelect: handleTargetSelected,
                    onCancel: onCancel,
                    hidesNetworkTarget: taskShare != nil,
                    title: flowTitle,
                    onBack: backToQuoteDraft
                )
            case let .purposePicker(target):
                PulsePostPurposePickerView(
                    target: target,
                    onSelect: { purpose in
                        current.step = .draft(target, purpose)
                    },
                    onBack: { current.step = .targetPicker },
                    title: flowTitle
                )
                // Back returns to the first step; a swipe from the edge would close the composer.
                .swipeBackDisabled()
            case let .draft(target, purpose):
                draftView(target: target, purpose: purpose)
            case .words:
                draftView(target: current.studioDraft?.toConnections == true ? .connections : nil, purpose: nil, onWords: true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Moment | Post (the new Pulse's +): one switch over the composer, to the Studio with the words and the first
        // picture. Only on a composer that + opened, while the new Pulse is on.
        .safeAreaInset(edge: .top, spacing: 0) {
            if current.studioDraft != nil, editingPostId == nil, quoting == nil, PulseReinventedFlags.shared.isOn {
                ReinventedPostMomentBar {
                    // Never while the post is going out; and over more than a Moment takes, the form's own question
                    // first: the tap closed the composer as ✕ does, without the question ✕ asks.
                    guard !current.isSending, ReinventedStudioPresenter.shared.hasRoomOrShowsIt() else { return }
                    if current.momentLeavesBehind { asksMomentSwitch = true } else { switchToMoment() }
                }
                .dialogsOpenHere { momentQuestion($0, at: .button(Self.momentSwitch)) }
            }
        }
    }

    private static let momentSwitch = "moment"

    /// "Discard changes?" on the way to a Moment, from the Moment | Post switch.
    private func momentQuestion(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog(
            "Discard changes?",
            isPresented: place.isPresented(asksMomentSwitch ? Self.momentSwitch : nil) { asksMomentSwitch = false },
            titleVisibility: .visible
        ) {
            Button("Discard", role: .destructive) { switchToMoment() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("You'll lose any unsaved edits.")
        }
    }

    /// "Moment" on the bar: the composer closes and the Studio opens with the first picture and the words.
    private func switchToMoment() {
        // A Moment is being made in another window: the words stay here, and the person is told.
        guard ReinventedStudioPresenter.shared.hasRoomOrShowsIt() else { return }
        let held = current.heldForStudio
        current.dropPostLayers()
        current.dropUnsent()
        onCancel()
        ReinventedCreateSwitch.shared.openMoment(held)
    }

    @ViewBuilder
    private func draftView(target: PulsePostingTarget?, purpose: PulseComposePurpose?, onWords: Bool = false) -> some View {
        // The words the Studio handed over (Moment | Post), on the first draft made.
        let studioWords = current.studioDraft?.body.trimmingCharacters(in: .whitespacesAndNewlines)
        let studioBody = studioWords?.isEmpty == false ? studioWords : nil
        let resolvedPurpose = purpose ?? (onWords ? wordsPurpose(for: target) : target.flatMap(prefillPurpose))
        let initialIntent = resolvedPurpose?.legacyIntent
            ?? prefillFeedIntent.flatMap { PulseComposeIntent.from(feedIntent: $0) }
            ?? .ask

        PulseComposeView(
            viewModel: current.draftModel(for: current.step) { replaced in
                // A quote moved to another audience or kind keeps the words and photos written so far; so does a post
                // that came from the Studio (Moment | Post).
                let carried = quoting == nil && current.studioDraft == nil ? nil : replaced
                let carriedBody = carried?.fields[.body]?.value.trimmingCharacters(in: .whitespacesAndNewlines)
                let model = PulseComposeViewModel(
                    intent: initialIntent,
                    identity: target.map(identity) ?? .personal,
                    postingTarget: target,
                    composePurpose: resolvedPurpose,
                    postId: editingPostId,
                    taskShare: taskShare,
                    prefillTitle: prefillTitle,
                    prefillBody: carriedBody?.isEmpty == false ? carriedBody : studioBody ?? prefillBody,
                    prefillDraft: prefillDraft,
                    quote: quoting,
                    opensOnWords: onWords
                )
                // From the Studio (Moment | Post): its pictures, its picked place, and the made-up name it was under.
                let studio = replaced == nil ? current.studioDraft : nil
                let studioPhotos = studio?.photos ?? []
                if let kept = carried?.photos, !kept.isEmpty {
                    model.setPhotos(kept)
                } else {
                    model.setPhotos(studioPhotos.isEmpty ? prefillPhotos : studioPhotos)
                }
                if let place = studio?.place, target?.isPlaceTarget ?? true { model.selectPlaceTag(place) }
                if studio?.underMadeUpName == true, studioPhotos.isEmpty { model.selectVoice(.penName) }
                // Stamp, Play and Illuminate on the first photo: only on a composer the new Pulse's + opened.
                if current.studioDraft != nil, editingPostId == nil, quoting == nil {
                    model.postLayers = replaced?.postLayers ?? ReinventedPostLayers()
                    model.fromPulse = true
                    model.making = current.studioDraft?.making
                }
                if onWords, startsEmpty {
                    model.keepsUnsent = true
                    // Nothing came with it: the post left unsent on this phone comes back.
                    let isEmpty = studioBody == nil && studioPhotos.isEmpty && studio?.place == nil && target == nil
                    if isEmpty, let unsent = PulseUnsentPostStore.read() { model.takeUp(unsent) }
                }
                return model
            },
            managesDismiss: false,
            onCancel: {
                current.dropUnsent()
                onCancel()
            },
            onPosted: onPosted,
            onChangeTarget: changeTarget
        )
    }

    /// The person's own new post, with nothing filled in for it.
    private var startsEmpty: Bool {
        editingPostId == nil && quoting == nil && taskShare == nil
            && prefillTitle == nil && prefillBody == nil && prefillDraft == nil && prefillPhotos.isEmpty
    }

    /// The first step reached by a quote's "Change": Back returns to the words, where X there would drop them. Nil for
    /// every other post.
    private var backToQuoteDraft: (@MainActor () -> Void)? {
        guard quoting != nil else { return nil }
        let session = current
        return { session.returnToDraft() }
    }

    /// A quote opens on Connections; "Change" goes back to the first step, where the audience and the kind of post
    /// are picked as for any post. Nil for every other post.
    private var changeTarget: (@MainActor () -> Void)? {
        guard quoting != nil else { return nil }
        let session = current
        return { session.step = .targetPicker }
    }

    private func handleTargetSelected(_ target: PulsePostingTarget) {
        current.leaveTargetPicker()
        // A task share always lands on the Local Update draft — RN skips
        // the purpose grid entirely (`gig/[id].tsx:541-542`).
        if taskShare != nil {
            current.step = .draft(target, .localUpdate)
            return
        }
        if target.isNetworkTarget {
            current.step = .draft(target, nil)
            return
        }
        if let prefill = prefillPurpose(for: target) {
            current.step = .draft(target, prefill)
            return
        }
        current.step = .purposePicker(target)
    }

    private func prefillPurpose(for target: PulsePostingTarget) -> PulseComposePurpose? {
        if taskShare != nil { return .localUpdate }
        // A card's own type wins: a deal and a Heads Up share one form family.
        if let purpose = prefillDraft?.purpose, PulseComposePurpose.allowed(for: target).contains(purpose) {
            return purpose
        }
        // A filtered feed opens its own type's form (Deals opens Deal), not the first form of its family.
        guard let postType = prefillFeedIntent?.postType,
              let candidate = PulseComposePurpose.allCases.first(where: { $0.postType == postType }) else { return nil }
        return PulseComposePurpose.allowed(for: target).contains(candidate) ? candidate : nil
    }

    /// A post that opens on its words is an Update to begin with; connections have no kinds.
    private func wordsPurpose(for target: PulsePostingTarget?) -> PulseComposePurpose? {
        target?.isNetworkTarget == true ? nil : .localUpdate
    }

    private func identity(for target: PulsePostingTarget) -> PulseComposeIdentity {
        switch target {
        case .home: .home
        case .business: .business
        default: .personal
        }
    }
}

#Preview {
    PulseComposeFlowView()
}
