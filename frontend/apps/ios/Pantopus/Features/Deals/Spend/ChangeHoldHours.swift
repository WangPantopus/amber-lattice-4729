//
//  ChangeHoldHours.swift
//  Pantopus
//
//  "Change hours", over the search, its permission or the offer that waits for them (`docs/product/deal-agent/20-hold-hours-contract.md`,
//  section 3): the hours' own step, then the words and the proof, as when they allowed it.
//

import SwiftUI

/// The search whose hours are being changed.
struct HoursOfDeal: Identifiable, Hashable {
    let id: String
}

extension View {
    /// The sheet for the hours of a permission that stands. It says what came of it once, and the page reads itself again.
    func changesHoldHours(_ deal: Binding<HoursOfDeal?>, onEnd: @escaping @MainActor (String, ToastKind) -> Void) -> some View {
        sheet(item: deal) { opened in
            ChangeHoldHours(dealId: opened.id, onClose: { deal.wrappedValue = nil }, onEnd: { words, kind in
                deal.wrappedValue = nil
                onEnd(words, kind)
            })
        }
    }
}

/// "Change hours", right under what waits for them.
struct ChangeHoursButton: View {
    let link: HoldHoursLink
    let onHours: (HoursOfDeal) -> Void

    var body: some View {
        if let dealId = link.dealId {
            DealQuietButton(act: DealAct(title: link.label, identifier: "hold.changeHours") { onHours(.init(id: dealId)) }, isTight: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                // Its words begin where the sentence above it does.
                .padding(.leading, 2 - Spacing.s3)
        }
    }
}

private struct ChangeHoldHours: View {
    @State private var model: HoldHoursModel
    private let onClose: @MainActor () -> Void
    private let onEnd: @MainActor (String, ToastKind) -> Void

    init(dealId: String, onClose: @escaping @MainActor () -> Void, onEnd: @escaping @MainActor (String, ToastKind) -> Void) {
        _model = State(initialValue: HoldHoursModel(dealId: dealId))
        self.onClose = onClose
        self.onEnd = onEnd
    }

    /// They chose others, and nothing is changed yet.
    private var holdsWork: Bool {
        model.step == .words || model.now.map { $0.blocked == nil && $0.hours.hours != model.draft.value } ?? false
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(
                title: model.step == .hours ? "Change hours" : "What you allow",
                isBusy: model.busy != nil,
                onBack: model.step == .words ? { model.goBack() } : nil,
                onClose: onClose
            )
            ScrollViewReader { proxy in
                ScrollView {
                    content
                        .wideColumnsMargins()
                        .padding(.top, Spacing.s2)
                        .padding(.bottom, Spacing.s8)
                        .id("hold.top")
                }
                // Each step is read from its top.
                .onChange(of: model.step) { proxy.scrollTo("hold.top", anchor: .top) }
                .bringsRefusalIntoSight(model.refusedDay == nil ? model.refusal : nil)
            }
            button
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .onChange(of: model.end) { _, end in
            if let end { onEnd(end.words, end.isChanged ? .success : .error) }
        }
        .keepsTypedWords(holdsWork, isBusy: model.busy != nil)
        .closesOnEscape(enabled: model.busy == nil && !holdsWork, perform: onClose)
        .cardIdealHeight(720)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("hold.hours")
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading: DealSkeleton(rows: 4)
        case let .unread(words): DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s10)
        case .ready:
            if let now = model.now {
                switch model.step {
                case .hours: hours(now)
                case .words:
                    if let words = model.words {
                        HoldWordsStep(
                            words: words,
                            isBusy: model.busy == .changing,
                            refusal: model.refusal,
                            onYes: { Task { await model.change() } },
                            onBack: { model.goBack() }
                        )
                    }
                }
            }
        }
    }

    /// While they can't be changed the ones they have are shown, whatever was being chosen.
    private func hours(_ now: HoldHoursNow) -> some View {
        HoldHoursStep(
            words: now.hours,
            draft: now.blocked == nil ? $model.draft : .constant(HoldHoursDraft(now.hours.hours)),
            refused: model.refusedDay.flatMap { day in model.refusal.map { (day, $0) } },
            refusal: model.refusedDay == nil ? model.refusal : nil,
            locked: now.blocked?.line
        )
    }

    /// Always in sight: whoever turns a clock and closes the sheet has changed nothing.
    @ViewBuilder private var button: some View {
        if model.stage == .ready, model.step == .hours, let now = model.now, now.blocked == nil {
            let isOnline = NetworkMonitor.shared.isOnline
            let isSame = model.draft.value == now.hours.hours
            DealBottomBar(
                primary: DealAct(
                    title: now.save,
                    isEnabled: isOnline && !isSame && model.draft.isPossible(now.hours),
                    isBusy: model.busy == .words,
                    identifier: "hold.saveHours"
                ) { Task { await model.readWords() } },
                why: isOnline ? (isSame ? "These are your hours already." : nil) : DealWords.offline,
                isNextStep: isOnline
            )
        }
    }
}
