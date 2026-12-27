//
//  LearningView.swift
//  Pantopus
//
//  "What I can learn from" (`docs/product/deal-agent/16-learning-screens.html`, 65): three sources, each off at first, with what is
//  read, how far back and what never is. What was suggested, what is remembered and what was declined stand under them. It opens
//  from "What Pantopus remembers".
//

import SwiftUI

struct LearningView: View {
    @State private var model = LearningModel()
    /// The source that is about to go off, while its question is open.
    @State private var stopping: LearningSource?
    let onBack: @MainActor () -> Void
    /// A source was turned on or off, or something was answered: a list beside it reads again.
    var onChanged: () -> Void = {}
    /// One remembered preference, by its id.
    let onOpenPreference: (String) -> Void
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.scenePhase) private var scenePhase
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: model.page?.title ?? LearningWords.page, onBack: onBack)
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
            .overlay(alignment: .bottom) { toast }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .task { await model.read() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
        .alert(
            "Stop using this?",
            isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } }),
            presenting: stopping
        ) { source in
            Button("Turn it off") { turn(source, on: false) }
            Button("Leave it on", role: .cancel) {}
        } message: { _ in
            Text("What came from it isn\u{2019}t used any more. You can keep or forget each one.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("learning.page")
    }

    @ViewBuilder private var toast: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("learning.toast")
        }
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading: DealSkeleton(rows: 4)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s16)
        case .gone:
            DealUnread(words: DealWords.gone) { await model.read() }.padding(.top, Spacing.s16)
        case .ready:
            if let page = model.page {
                WideColumns {
                    sources(page).placeColumn(.leading, order: 0)
                    known(page).placeColumn(.trailing, order: 1)
                }
            }
        }
    }

    private func sources(_ page: LearningPageResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(page.promise)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let problem = model.problem { DealCard(title: problem, tone: .warning, identifier: "learning.problem") }
            ForEach(page.sources) { source in
                LearningSourceCard(source: source, isBusy: model.busy == source.id, rests: model.busy != nil) { isOn in
                    if isOn { turn(source, on: true) } else { stopping = source }
                }
            }
            DealNote(text: page.never).accessibilityIdentifier("learning.never")
        }
        .padding(.bottom, Spacing.s3)
    }

    private func known(_ page: LearningPageResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            let held = model.stillHeld
            if !held.isEmpty {
                DealOverline(text: "Not used any more")
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(held) { one in
                        if one.id != held.first?.id { PlaceRowDivider() }
                        LearningRow(title: one.title, line: "Keep or forget it", identifier: "learning.held") { onOpenPreference(one.id) }
                    }
                }
            }
            if !model.touched.isEmpty { TouchedList(touched: model.touched, onOpen: open) }
            if let suggestion = page.suggestion {
                SuggestionCard(suggestion: suggestion) { answer in
                    model.toast = ToastMessage(text: LearningWords.said(after: answer), kind: .success)
                    onChanged()
                    Task { await model.read() }
                } onStale: {
                    Task { await model.read() }
                }
            }
            // What was put aside just now stands above already.
            let kept = page.preferences.filter { one in !held.contains { $0.id == one.memoryId } }
            if !kept.isEmpty {
                DealOverline(text: "Remembered")
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(kept) { one in
                        if one.id != kept.first?.id { PlaceRowDivider() }
                        LearningRow(title: one.title, line: one.stateLine, identifier: "learning.preference") {
                            onOpenPreference(one.memoryId)
                        }
                    }
                }
            }
            if !page.declined.isEmpty { declined(page.declined) }
        }
    }

    @ViewBuilder
    private func declined(_ list: [LearningPageResponse.Declined]) -> some View {
        DealOverline(text: "You said No thanks")
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(list) { one in
                if one.id != list.first?.id { PlaceRowDivider() }
                LearningDeclinedRow(declined: one, isBusy: model.busy == one.id, rests: model.busy != nil) {
                    Task { await model.askAgain(about: one) }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("learning.declined")
    }

    private func turn(_ source: LearningSource, on: Bool) {
        Task {
            await model.turn(source, on: on)
            onChanged()
        }
    }

    private func open(_ link: String) {
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }
}

/// A source with its own toggle. It moves only once the server has it.
private struct LearningSourceCard: View {
    let source: LearningSource
    let isBusy: Bool
    let rests: Bool
    let onTurn: (Bool) -> Void

    var body: some View {
        Toggle(isOn: Binding(get: { source.isOn }, set: { onTurn($0) })) {
            VStack(alignment: .leading, spacing: 3) {
                Text(source.title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(source.line)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextStrong)
                Text([source.range, source.sinceLine].compactMap(\.self).joined(separator: " · ").dotsStay)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .tint(Theme.Color.primarySolid)
        .disabled(rests)
        .opacity(isBusy ? 0.6 : 1)
        .dealBox()
        .accessibilityIdentifier("learning.source.\(source.id)")
    }
}

/// "Pickup for small items   Ask me again".
private struct LearningDeclinedRow: View {
    let declined: LearningPageResponse.Declined
    let isBusy: Bool
    let rests: Bool
    let onAsk: () -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s3) {
                title.fixedSize()
                Spacer(minLength: Spacing.s2)
                button
            }
            VStack(alignment: .leading, spacing: 0) {
                title.fixedSize(horizontal: false, vertical: true)
                button
            }
            .padding(.top, Spacing.s2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, Spacing.s1)
        .frame(minHeight: 48)
    }

    private var title: some View {
        Text(declined.title)
            .scaledFont(16)
            .foregroundStyle(Theme.Color.appText)
    }

    private var button: some View {
        Button(action: onAsk) {
            Text(isBusy ? TakenCareSentences.saving : declined.label)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(rests ? Theme.Color.appTextMuted : Theme.Color.primaryInk)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .disabled(rests)
        .accessibilityLabel("\(declined.label): \(declined.title)")
        .accessibilityIdentifier("learning.askAgain")
    }
}
