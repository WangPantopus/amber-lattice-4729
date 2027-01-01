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
    /// Said over the search it started.
    @State private var says: String?
    /// The home's own search, joined in its place.
    @State private var joined: String?

    var body: some View {
        if let found {
            DealPageView(id: found, says: says, onBack: onBack)
        } else if let joined {
            HomeSearchPage(id: joined, onBack: onBack)
        } else {
            FindItemView(
                model: FindItemModel(start: start),
                onBack: onBack,
                onJoined: { joined = $0 },
                onSays: { says = $0 },
                onFound: { found = $0 }
            )
        }
    }
}

struct FindItemView: View {
    @State private var model: FindItemModel
    private let isSheet: Bool
    private let onBack: @MainActor () -> Void
    /// The home's own is followed in its place; without a place for it, its page opens by its link.
    private let onJoined: ((String) -> Void)?
    /// What to say about it once it is on.
    private let onSays: (String) -> Void
    /// The search is on, with its id.
    private let onFound: (String) -> Void
    @State private var seesRunning = false
    /// It stays an alert: said in place of the buttons.
    @State private var savedOnly: String?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.appSceneID) private var scene

    init(
        model: FindItemModel,
        isSheet: Bool = false,
        onBack: @escaping @MainActor () -> Void,
        onJoined: ((String) -> Void)? = nil,
        onSays: @escaping (String) -> Void = { _ in },
        onFound: @escaping (String) -> Void
    ) {
        _model = State(initialValue: model)
        self.isSheet = isSheet
        self.onBack = onBack
        self.onJoined = onJoined
        self.onSays = onSays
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
                    case .ready: if let asking = model.asking { alreadyLooking(asking) } else { form }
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
        .task(id: model.asked) {
            if model.stage == .ready { await model.reader.readBack(model.terms) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in model.askAboutHome() }
        .task(id: model.neededList) { await model.readList() }
        .onChange(of: model.reader.isRead(model.terms)) { _, isRead in
            guard isRead else { return }
            model.wasRead()
            if !TextEditingState.shared.isEditing(in: scene) { model.askAboutHome() }
        }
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
                if let joined = model.joinedAtHome {
                    DealCard(title: joined.title, line: joined.line, tone: .info, opens: true, identifier: "findItem.joinedAtHome") {
                        open(joined.id)
                    }
                }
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

    private func alreadyLooking(_ found: DealHousehold.Existing) -> some View {
        AlreadyLooking(found: found, onJoined: open, onSeparate: { model.separate() }, onClose: { onBack() })
    }

    private func open(_ homeSearch: String) {
        if let onJoined {
            onJoined(homeSearch)
        } else {
            onBack()
            DeepLinkRouter.shared.handle(path: "/home-searches/\(homeSearch)")
        }
    }

    // MARK: What Pantopus may do

    private var permission: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let household = model.reader.seen?.household {
                WhoseSearch(options: household.options, chosen: model.whose) { choice in
                    Keyboard.close()
                    model.reader.shareHome = choice == "home"
                }
            }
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
                if let next = model.nextLine { DealNote(text: next).accessibilityIdentifier("findItem.next") }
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
                    title: model.isChange ? "Use these instructions" : model.repeating.isOn ? "Start repeating" : "Start looking",
                    isEnabled: NetworkMonitor.shared.isOnline && model.reader.isRead(model.terms) && !model.needsHome,
                    isBusy: model.reader.isSaving,
                    identifier: "findItem.start"
                ) {
                    Keyboard.close()
                    if model.existingAtHome != nil { return model.askAboutHome() }
                    Task {
                        guard let id = await model.save() else { return }
                        if model.reader.staysMine {
                            onSays("I\u{2019}m looking. This is just yours: nobody else lives at this home on Pantopus.")
                        }
                        onFound(id)
                    }
                },
                quiet: model.isChange ? nil : DealAct(
                    title: model.start.watchId == nil && !model.repeating.isOn ? "Save search only" : "Not now",
                    isEnabled: NetworkMonitor.shared.isOnline,
                    isBusy: model.isSavingAlert,
                    identifier: "findItem.saveOnly"
                ) {
                    Keyboard.close()
                    if model.repeating.isOn { return onBack() }
                    Task { savedOnly = await model.saveOnly() }
                },
                why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline,
                isInline: true
            )
            if !model.isChange, !model.repeating.isOn {
                DealNote(text: model.start.isKept
                    ? model.start.staysAsIs
                    : "An alert keeps the words, the kind of thing, the price and the distance. "
                    + "It doesn\u{2019}t know what it must have, or by when.")
            }
        }
    }
}
