//
//  RepeatTasks.swift
//  Pantopus
//
//  A poster's instructions for each new task they post themself (`docs/product/deal-agent/16-learning-screens.html`, 70C and 70D): which
//  kinds of work, which hours, the limit of one task and of all of them. What must be included, the day and the end belong to each
//  task. They still pick and pay every time.
//

import Observation
import SwiftUI

extension PosterTerms: ItemGoalTerms {
    func shown(came _: PosterTerms?) -> PosterTerms {
        self
    }
}

@Observable
@MainActor
final class RepeatTasksModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String), full(String)
    }

    private(set) var stage = Stage.reading
    /// Dollars as typed.
    var limit = "" {
        didSet { if limit != oldValue { terms.limitCents = DealMoney.cents(typed: limit) } }
    }

    var terms: PosterTerms {
        didSet { if terms != oldValue { edited() } }
    }

    /// The kinds of work it is for, and the hours; no hours is any.
    var categories: [String] = [] {
        didSet { if categories != oldValue { edited() } }
    }

    var windows: [HelperTerms.Window] = [] {
        didSet { if windows != oldValue { edited() } }
    }

    var repeating: RepeatDraft {
        didSet { if repeating != oldValue { edited() } }
    }

    /// What is missing is said once they tried.
    private(set) var hasTried = false
    private(set) var changedElsewhere: String?
    /// The first row that keeps it from starting, once it was tried.
    private(set) var stoppedAt: DealProblemPlace?
    let reader: ItemGoalReader<PosterTerms>
    @ObservationIgnored private var opened: Asked?
    /// The task it begins from, for its kind of work.
    @ObservationIgnored private var gigId: String?
    @ObservationIgnored private let api: APIClient

    struct Asked: Equatable {
        let terms: PosterTerms
        let repeats: RepeatTerms?
    }

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    /// From one task: its kind of work, its limit where there is one, and what matters most. Nothing starts.
    init(
        category: String? = nil,
        gigId: String? = nil,
        from given: PosterTerms? = nil,
        clock: RepeatTerms? = nil,
        api: APIClient = .shared
    ) {
        self.api = api
        self.gigId = gigId
        reader = ItemGoalReader(role: "poster", api: api)
        var first = PosterTerms(limitCents: given?.limitCents)
        if let given { first.priority = given.priority }
        terms = first
        repeating = RepeatDraft(clock ?? RepeatTerms())
        categories = clock?.categories ?? category.map { [$0] } ?? []
        limit = DealMoney.typed(cents: given?.limitCents)
        reader.repeats = asked.repeats
    }

    /// One that repeats already, opened for a change.
    init?(changing page: DealPageResponse, api: APIClient = .shared) {
        guard let clock = page.repeats?.clock, let draft = RepeatDraft(page: page),
              case let .poster(given)? = page.terms else { return nil }
        self.api = api
        reader = ItemGoalReader(role: "poster", api: api)
        terms = given
        repeating = draft
        reader.rule = (page.id, page.revision)
        categories = clock.categories ?? []
        windows = clock.windows ?? []
        limit = DealMoney.typed(cents: given.limitCents)
        reader.repeats = asked.repeats
    }

    var isChange: Bool {
        reader.rule != nil
    }

    var asked: Asked {
        Asked(terms: terms, repeats: repeating.terms(categories: categories, windows: windows.isEmpty ? nil : windows))
    }

    var isTouched: Bool {
        opened.map { $0 != asked } ?? false
    }

    var zone: TimeZone {
        reader.seen?.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    private func edited() {
        reader.edited()
        reader.repeats = asked.repeats
        hasTried = false
    }

    func problem(_ field: String) -> String? {
        guard let line = reader.problem(field) else { return nil }
        // Nothing chosen yet isn't wrong before somebody tries.
        return field == "repeat.categories" && !hasTried ? nil : line
    }

    /// Said over the buttons: it has no row of its own.
    var otherProblems: [String] {
        (reader.seen?.problems ?? []).filter { $0.field?.hasPrefix("repeat.") != true && $0.field != "limit_cents" }.map(\.line)
    }

    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            // Unread, it is chosen by hand.
            if let gigId, categories.isEmpty,
               let detail: GigDetailResponse = try? await api.request(GigsEndpoints.detail(id: gigId)),
               let kind = detail.gig.category, GigComposeCategory.allCases.contains(where: { $0 != .other && $0.backendLabel == kind }) {
                categories = [kind]
            }
            let seen = try await reader.preview(terms)
            terms = seen.terms
            limit = DealMoney.typed(cents: seen.terms.limitCents)
            reader.begin(seen)
            opened = asked
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
        }
    }

    func toggle(_ category: String) {
        if categories.contains(category) {
            categories.removeAll { $0 == category }
        } else if categories.count < 8 {
            categories.append(category)
        }
    }

    /// Turns on what was read, and nothing else. Its id, once the server said so.
    func save() async -> String? {
        hasTried = true
        guard reader.isRead(terms) else { return nil }
        guard reader.seen?.cardId != nil else {
            stop()
            return nil
        }
        let id = await reader.start(terms)
        if id != nil { opened = asked } else if reader.isStale { await readChanged(reader.refusal ?? DealWords.unsure) }
        return id
    }

    private func stop() {
        guard let problem = reader.seen?.problems?.first(where: { $0.field != nil }), let field = problem.field else { return }
        let ofTasks = ["repeat.categories", "repeat.windows", "limit_cents"]
        let place = ofTasks.contains(field) ? "repeatTasks.at.\(field)" : field.hasPrefix("repeat.") ? RepeatFields.place : nil
        guard let place else { return }
        stoppedAt = DealProblemPlace(id: place, words: problem.line, tries: (stoppedAt?.tries ?? 0) + 1)
    }

    /// Changed or paused elsewhere: what it says now is read before anything is saved over it.
    private func readChanged(_ words: String) async {
        guard let id = reader.rule?.id else { return }
        stage = .reading
        guard let page: DealPageResponse = try? await api.request(DealEndpoints.page(id: id)),
              let clock = page.repeats?.clock, let draft = RepeatDraft(page: page), case let .poster(given)? = page.terms else {
            stage = .unread(DealWords.unread)
            return
        }
        reader.rule = (page.id, page.revision)
        repeating = draft
        categories = clock.categories ?? []
        windows = clock.windows ?? []
        terms = given
        await read()
        changedElsewhere = words
    }
}

struct RepeatTasksView: View {
    @State private var model: RepeatTasksModel
    @State private var choosesKinds = false
    @State private var choosesHours = false
    @State private var seesRunning = false
    private let isSheet: Bool
    private let onBack: @MainActor () -> Void
    /// It repeats now, with its id.
    private let onStarted: (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    init(
        model: RepeatTasksModel,
        isSheet: Bool = true,
        onBack: @escaping @MainActor () -> Void,
        onStarted: @escaping (String) -> Void
    ) {
        _model = State(initialValue: model)
        self.isSheet = isSheet
        self.onBack = onBack
        self.onStarted = onStarted
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isSheet {
                DealSheetBar(title: "Repeat for new tasks", isBusy: model.reader.isSaving) { onBack() }
            } else {
                DealTopBar(title: "Repeat for new tasks", onBack: onBack)
            }
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton(rows: 5)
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
            .bringsRefusalIntoSight(model.reader.refusal)
            .bringsProblemIntoSight(model.stoppedAt)
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task {
            await model.read()
            choosesKinds = model.categories.isEmpty
        }
        .task(id: model.stage == .ready ? model.asked : nil) {
            if model.stage == .ready { await model.reader.readBack(model.terms) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("repeatTasks")
    }

    private var form: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let changed = model.changedElsewhere { DealCard(title: changed, tone: .warning, identifier: "repeatTasks.changed") }
                rules
                priority
                RepeatFields(
                    role: .poster,
                    draft: $model.repeating,
                    problem: { model.problem($0) },
                    zone: model.zone,
                    isAlways: true
                )
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            permission.placeColumn(.trailing, order: 1)
        }
    }

    private var rules: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 0) {
                DealRow(
                    label: "For",
                    value: model.categories.isEmpty ? "Choose" : model.categories.joined(separator: " · "),
                    problem: model.problem("repeat.categories"),
                    opens: true,
                    isOpen: choosesKinds,
                    identifier: "repeatTasks.kinds"
                ) { withAnimation(.easeInOut(duration: 0.2)) { choosesKinds.toggle() } }
                if choosesKinds { kinds }
            }
            .id("repeatTasks.at.repeat.categories")
            PlaceRowDivider()
            VStack(alignment: .leading, spacing: 0) {
                DealRow(
                    label: "Only at these hours",
                    value: model.windows.isEmpty ? "Any" : model.windows.map(FindWorkModel.text).joined(separator: "; "),
                    problem: model.problem("repeat.windows"),
                    opens: true,
                    isOpen: choosesHours,
                    identifier: "repeatTasks.hours"
                ) { withAnimation(.easeInOut(duration: 0.2)) { choosesHours.toggle() } }
                if choosesHours { hours }
            }
            .id("repeatTasks.at.repeat.windows")
            PlaceRowDivider()
            DealAmountRow(
                label: "Max total, with fees",
                placeholder: "None",
                text: $model.limit,
                isStrong: true,
                problem: model.problem("limit_cents"),
                identifier: "repeatTasks.limit"
            )
            .id("repeatTasks.at.limit_cents")
            FindItemHint(words: "For each task. Only you see it.")
        }
    }

    private var kinds: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 140), alignment: .leading)]) {
            ForEach(GigComposeCategory.allCases.filter { $0 != .other }, id: \.self) { category in
                DealTickRow(
                    title: category.backendLabel,
                    isOn: model.categories.contains(category.backendLabel),
                    identifier: "repeatTasks.kind.\(category.rawValue)"
                ) { model.toggle(category.backendLabel) }
            }
        }
        .padding(.bottom, Spacing.s2)
    }

    private var hours: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(model.windows.indices, id: \.self) { index in
                HoursFields(
                    window: Binding(
                        get: {
                            // Gone while its fields still stand there.
                            model.windows.indices.contains(index) ? model.windows[index] : .init(days: [6], from: "09:00", to: "12:00")
                        },
                        set: { if model.windows.indices.contains(index) { model.windows[index] = $0 } }
                    ),
                    onRemove: { if model.windows.indices.contains(index) { model.windows.remove(at: index) } },
                    identifier: "repeatTasks.hours.\(index)"
                )
                PlaceRowDivider()
            }
            if model.windows.count < 7 {
                DealQuietButton(act: DealAct(title: "Add hours", identifier: "repeatTasks.hours.add") {
                    model.windows.append(.init(days: [6, 7], from: "09:00", to: "17:00"))
                })
            }
        }
        .padding(.bottom, Spacing.s2)
    }

    private var priority: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What matters most")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            DealSegments(
                choices: DealPriority.allCases,
                chosen: $model.terms.priority,
                identifier: "repeatTasks.priority",
                about: "What matters most"
            ) { $0.label }
        }
        .dealBox()
    }

    private var permission: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let seen = model.reader.seen {
                DealAllows(words: DealPermission(seen), isFresh: model.reader.isRead(model.terms), identifier: "repeatTasks")
            }
            ForEach(model.otherProblems, id: \.self) { DealCard(title: $0, tone: .warning, identifier: "repeatTasks.problem") }
            if let words = model.reader.refusal { refusal(words) }
            DealBottomBar(
                primary: DealAct(
                    title: model.isChange ? "Use these instructions" : "Start repeating",
                    isEnabled: NetworkMonitor.shared.isOnline && model.reader.isRead(model.terms),
                    isBusy: model.reader.isSaving,
                    identifier: "repeatTasks.start"
                ) {
                    Keyboard.close()
                    Task {
                        if let id = await model.save() {
                            onStarted(id)
                        } else if model.problem("repeat.categories") != nil {
                            choosesKinds = true
                        }
                    }
                },
                quiet: DealAct(title: model.isChange ? "Leave it as it is" : "Not now", identifier: "repeatTasks.notNow") { onBack() },
                why: NetworkMonitor.shared.isOnline ? model.hasTried ? model.problem("repeat.categories") : nil : DealWords.offline,
                isInline: true
            )
        }
    }

    private func refusal(_ words: String) -> some View {
        VStack(spacing: Spacing.s2) {
            DealCard(
                title: words,
                tone: .warning,
                opens: model.reader.existing != nil,
                identifier: "repeatTasks.refusal",
                action: model.reader.existing.map { id in { onStarted(id) } }
            )
            if model.reader.isFull {
                DealQuietButton(act: DealAct(title: DealWords.seeRunning, identifier: "repeatTasks.running") { seesRunning = true })
                    .showsWhatRuns($seesRunning) { await model.reader.readBack(model.terms) }
            } else if !model.reader.isRead(model.terms) {
                DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "repeatTasks.readAgain") {
                    Task { await model.reader.readBack(model.terms) }
                })
            }
        }
        .id(RefusalInSight.place)
    }
}
