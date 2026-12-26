//
//  FindItemView.swift
//  Pantopus
//
//  "Buy with Pantopus" (`docs/product/deal-agent/17-review-screens.html`, 78A, and `design-revision-2.html`, 03A). A saved search is only
//  an alert until its owner says more: "Save search only" always stands beside starting. On a big screen what is looked for and what
//  Pantopus may do stand side by side.
//

import SwiftUI

/// Where "Find it for me" leads: the form, then the search it started, in its place.
struct FindItemScreen: View {
    let start: FindItemStart
    let onBack: @MainActor () -> Void
    @State private var found: String?

    var body: some View {
        if let found {
            DealPageView(id: found, onBack: onBack)
        } else {
            FindItemView(model: FindItemModel(start: start), onBack: onBack) { found = $0 }
        }
    }
}

struct FindItemView: View {
    @State private var model: FindItemModel
    private let isSheet: Bool
    private let onBack: @MainActor () -> Void
    /// The search is on, with its id.
    private let onFound: (String) -> Void
    @State private var seesRunning = false
    /// It stays an alert: said in place of the buttons.
    @State private var savedOnly: String?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    init(
        model: FindItemModel,
        isSheet: Bool = false,
        onBack: @escaping @MainActor () -> Void,
        onFound: @escaping (String) -> Void
    ) {
        _model = State(initialValue: model)
        self.isSheet = isSheet
        self.onBack = onBack
        self.onFound = onFound
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isSheet {
                DealSheetBar(title: model.isChange ? "Change search" : "Buy with Pantopus", isBusy: model.reader.isSaving) { onBack() }
            } else {
                DealTopBar(title: "Buy with Pantopus", onBack: onBack)
            }
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading, .exists: DealSkeleton(rows: 6)
                    case let .unread(words): DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s10)
                    case let .full(words): DealUnread(words: words, isFull: true) { await model.read() }.padding(.top, Spacing.s10)
                    case .ready: form
                    }
                }
                .wideColumnsMargins()
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s8)
            }
            .scrollDismissesKeyboard(.interactively)
            // One they have already is said where they typed it.
            .bringsRefusalIntoSight(model.reader.existing == nil ? model.reader.refusal ?? model.savedAlert : nil)
            .bringsProblemIntoSight(model.stoppedAt)
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .task(id: model.stage == .ready ? model.terms : nil) {
            if model.stage == .ready { await model.reader.readBack(model.terms) }
        }
        .task(id: model.neededList) { await model.readList() }
        .onChange(of: model.suggestedTarget) { model.fillSuggested() }
        .onChange(of: model.stage) { _, stage in if case let .exists(id) = stage { onFound(id) } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("findItem")
    }

    private var form: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let changed = model.changedElsewhere {
                    DealCard(title: changed, tone: .warning, identifier: "findItem.changed").id(DealProblemPlace.changedElsewhere)
                }
                if model.needsHome { noHome }
                DealGoal(
                    title: heading,
                    line: model.isGoalOpen ? nil : model.goalLine,
                    problem: model.isGoalOpen ? nil : model.problem("by") ?? model.problem("until"),
                    isOpen: model.isGoalOpen,
                    identifier: "findItem.goal",
                    onToggle: {
                        Keyboard.close()
                        withAnimation(.easeInOut(duration: 0.2)) { model.isGoalOpen.toggle() }
                    },
                    content: { FindItemGoalFields(model: model) }
                )
                if let id = model.reader.existing, let words = model.reader.refusal {
                    DealCard(title: words, tone: .warning, opens: true, identifier: "findItem.exists") { onFound(id) }
                }
                if model.levels.count > 1 {
                    DealLevels(choices: model.levels, chosen: model.level, identifier: "findItem") { level in
                        Keyboard.close()
                        withAnimation(.easeInOut(duration: 0.2)) { model.level = level }
                    }
                }
                FindItemRules(model: model)
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            permission.placeColumn(.trailing, order: 1)
        }
    }

    /// "One standing desk", once something was said.
    private var heading: String {
        let isEmpty = (model.terms.query ?? "").isEmpty && model.terms.kind == nil && model.terms.category == nil
        return isEmpty ? "What are you looking for?" : model.reader.seen?.title ?? "What are you looking for?"
    }

    private var noHome: some View {
        VStack(spacing: Spacing.s3) {
            DealCard(
                title: "Add your home to search near it.",
                line: "The distance is counted from your home. Nobody sees it.",
                tone: .warning,
                identifier: "findItem.noHome"
            )
            if let rootTabs {
                DecisionButton(act: Decision.Act(
                    id: "home", title: rootTabs.hasHome ? "Verify your home" : "Add your home", style: .outlined
                )) { rootTabs.openHomeToVerify() }
                    .accessibilityIdentifier("findItem.addHome")
            }
        }
        .id("findItem.at.radius_miles")
    }

    // MARK: What Pantopus may do

    private var permission: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let seen = model.reader.seen {
                DealAllows(words: DealPermission(seen), isFresh: model.reader.isRead(model.terms), identifier: "findItem")
                if DealPrivateFlags.shared.isOn {
                    ForEach([seen.privateLine, seen.linkedLine].compactMap(\.self), id: \.self) { DealNote(text: $0) }
                }
            }
            ForEach(model.otherProblems, id: \.self) { DealCard(title: $0, tone: .warning, identifier: "findItem.problem") }
            if let savedOnly {
                DealCard(title: savedOnly, tone: .good, identifier: "findItem.savedOnly")
                DealBottomBar(primary: DealAct(title: "Done", identifier: "findItem.done") { onBack() }, isInline: true)
            } else {
                if model.reader.existing == nil, let words = model.reader.refusal ?? model.savedAlert { refusal(words) }
                buttons
            }
        }
    }

    private func refusal(_ words: String) -> some View {
        VStack(spacing: Spacing.s2) {
            DealCard(title: words, tone: .warning, identifier: "findItem.refusal")
            if model.reader.isFull {
                DealQuietButton(act: DealAct(title: DealWords.seeRunning, identifier: "findItem.running") { seesRunning = true })
                    .showsWhatRuns($seesRunning) { await model.reader.readBack(model.terms) }
            }
            if !model.reader.isRead(model.terms), !model.reader.isFull, model.savedAlert == nil {
                DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "findItem.readAgain") {
                    Task { await model.reader.readBack(model.terms) }
                })
            }
        }
        .id(RefusalInSight.place)
    }

    private var buttons: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            DealBottomBar(
                primary: DealAct(
                    title: model.isChange ? "Use these instructions" : "Start looking",
                    isEnabled: NetworkMonitor.shared.isOnline && model.reader.isRead(model.terms) && !model.needsHome,
                    isBusy: model.reader.isSaving,
                    identifier: "findItem.start"
                ) {
                    Keyboard.close()
                    Task { if let id = await model.save() { onFound(id) } }
                },
                quiet: model.isChange ? nil : DealAct(
                    title: model.start.watchId == nil ? "Save search only" : "Not now",
                    isEnabled: NetworkMonitor.shared.isOnline,
                    isBusy: model.isSavingAlert,
                    identifier: "findItem.saveOnly"
                ) {
                    Keyboard.close()
                    Task { savedOnly = await model.saveOnly() }
                },
                why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline,
                isInline: true
            )
            if !model.isChange {
                DealNote(text: model.start.isKept
                    ? model.start.staysAsIs
                    : "An alert keeps the words, the kind of thing, the price and the distance. "
                    + "It doesn\u{2019}t know what it must have, or by when.")
            }
        }
    }
}
