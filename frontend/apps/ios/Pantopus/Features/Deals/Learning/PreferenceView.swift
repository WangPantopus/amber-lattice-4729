//
//  PreferenceView.swift
//  Pantopus
//
//  One remembered preference (`docs/product/deal-agent/16-learning-screens.html`, 72 and 73, after the design's 08B): why it is
//  there, where it is used, what forgetting it changes, and what it changed. It never allowed anything, so forgetting it takes
//  nothing back.
//

import SwiftUI

struct PreferenceView: View {
    @State private var model: PreferenceModel
    /// The answer that is ticked while it is edited.
    @State private var editing: String?
    @State private var asksToForget = false
    let onBack: @MainActor () -> Void
    /// Kept, changed, or (true) forgotten: the list it came from reads again.
    let onChanged: (Bool) -> Void
    /// Where a search that uses it opens, by its id; nil: where its link leads.
    let onOpenDeal: ((String) -> Void)?
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.scenePhase) private var scenePhase
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    init(
        memoryId: String,
        onBack: @escaping @MainActor () -> Void,
        onChanged: @escaping (Bool) -> Void = { _ in },
        onOpenDeal: ((String) -> Void)? = nil
    ) {
        _model = State(initialValue: PreferenceModel(memoryId: memoryId))
        self.onBack = onBack
        self.onChanged = onChanged
        self.onOpenDeal = onOpenDeal
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            // Beside the list its page says that already.
            if !isBeside { DealTopBar(title: TakenCareSentences.remembers, onBack: onBack) }
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .task { await model.read() }
        .onChange(of: scenePhase) { _, phase in if phase == .active, editing == nil { Task { await model.read() } } }
        .alert("Forget \u{201C}\(model.page?.title ?? "")\u{201D}?", isPresented: $asksToForget, presenting: model.page?.forget) { _ in
            Button(model.page?.label("forget") ?? "Forget preference", role: .destructive) {
                Task { if await model.forget() { onChanged(true) } }
            }
            Button("Keep it", role: .cancel) {}
        } message: { words in
            Text([words.line, words.note].compactMap(\.self).joined(separator: " "))
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("preference.page")
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading: DealSkeleton(rows: 3)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s16)
        case .gone:
            EmptyState(icon: .bookmark, headline: "This isn\u{2019}t remembered any more.", subcopy: "")
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("preference.gone")
        case .forgotten: forgotten
        case .ready:
            if let page = model.page {
                WideColumns {
                    about(page).placeColumn(.leading, order: 0)
                    ways(page).placeColumn(.trailing, order: 1)
                }
            }
        }
    }

    /// What was forgotten on one side, what that touched and the way on beside it: nothing lies across a fold.
    private var forgotten: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealHeading(text: "Forgotten")
                if let title = model.forgotten { DealCard(title: title, identifier: "preference.what") }
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if !model.touched.isEmpty {
                    TouchedList(touched: model.touched, onOpen: open)
                } else if !model.isTouchedUnknown {
                    DealNote(text: "Nothing else changed.")
                }
                DealBottomBar(primary: DealAct(title: "Done", identifier: "preference.done", run: onBack), isInline: true)
            }
            .placeColumn(.trailing, order: 1)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("preference.forgotten")
    }

    private func about(_ page: LearningPreferenceResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                DealHeading(text: page.title)
                DealNote(text: page.rememberedLine)
            }
            DealCard(
                title: page.isHeld ? page.why.line : page.why.title,
                line: page.isHeld ? nil : page.why.line,
                tone: page.isHeld ? .warning : .plain,
                identifier: page.isHeld ? "preference.held" : "preference.why"
            )
            if !model.touched.isEmpty { TouchedList(touched: model.touched, onOpen: open) }
            if page.usedIn.rows.isEmpty {
                DealNote(text: "\(page.usedIn.title).").accessibilityIdentifier("preference.unused")
            } else {
                DealOverline(text: page.usedIn.title)
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(page.usedIn.rows) { use in
                        if use.id != page.usedIn.rows.first?.id { PlaceRowDivider() }
                        LearningRow(title: use.title, line: use.line, identifier: "preference.use") {
                            if let link = use.link { open(link) }
                        }
                    }
                }
            }
        }
        .padding(.bottom, Spacing.s3)
    }

    @ViewBuilder
    private func ways(_ page: LearningPreferenceResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let problem = model.problem { DealCard(title: problem, tone: .warning, identifier: "preference.problem") }
            if let editing, let edit = page.edit {
                choices(edit, chosen: editing)
            } else {
                DealCard(
                    title: page.forget.title,
                    line: [page.forget.line, page.forget.note].compactMap(\.self).joined(separator: " "),
                    identifier: "preference.ifForgotten"
                )
                buttons(page)
            }
        }
    }

    @ViewBuilder
    private func choices(_ edit: LearningPreferenceResponse.Edit, chosen: String) -> some View {
        DealOverline(text: edit.title)
        ForEach(edit.choices) { choice in
            DealCard(
                title: choice.label,
                isChosen: choice.value == chosen,
                identifier: "preference.choice.\(choice.value)"
            ) { editing = choice.value }
        }
        DealBottomBar(
            primary: DealAct(
                title: "Save",
                // As it is already: nothing to save, but for one that was put aside it makes it their own word.
                isEnabled: model.page?.isHeld == true || edit.choices.first { $0.value == chosen }?.chosen == false,
                isBusy: model.busy == .edit,
                identifier: "preference.save"
            ) { Task { if await model.change(to: chosen) { saved() } } },
            quiet: DealAct(title: "Not now", identifier: "preference.notNow") { editing = nil },
            isInline: true
        )
    }

    private func buttons(_ page: LearningPreferenceResponse) -> some View {
        let isBusy = model.busy != nil
        return VStack(spacing: Spacing.s2) {
            if let label = page.label("keep") {
                DealBottomBar(
                    primary: DealAct(title: label, isEnabled: !isBusy, isBusy: model.busy == .keep, identifier: "preference.keep") {
                        Task { if await model.keep() { saved() } }
                    },
                    isInline: true
                )
            }
            if let label = page.label("edit"), let edit = page.edit {
                LearningButton(title: label, identifier: "preference.edit") {
                    editing = edit.choices.first { $0.chosen }?.value ?? edit.choices.first?.value
                }
                .disabled(isBusy)
            }
            DealQuietButton(
                act: DealAct(
                    title: page.label("forget") ?? "Forget preference",
                    isBusy: model.busy == .forget,
                    isDestructive: true,
                    identifier: "preference.forget"
                ) { asksToForget = true },
                rests: isBusy
            )
        }
    }

    private func saved() {
        editing = nil
        onChanged(false)
    }

    private func open(_ link: String) {
        if let onOpenDeal, link.contains("://deals/"), let id = link.split(separator: "/").last { return onOpenDeal(String(id)) }
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }
}
