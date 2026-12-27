//
//  TablePage.swift
//  Pantopus
//
//  One table asked for at a café (contract 15, section 6.3), from the person's side: where it stands, until when, and the
//  one or two things they can do. The same page from asking to the day itself (`pantopus://tables/:id`). "Held" is the
//  café's word, never ours, and a hold isn't shown as one after its end.
//

import SwiftUI

@Observable
@MainActor
final class TablePageModel {
    /// Another one once the café was asked again: the page goes on with the new request.
    private(set) var id: String
    private(set) var request: TableRequestDTO?
    private(set) var isGone = false
    private(set) var couldNotRead = false
    private(set) var readAt: Date?
    private(set) var busy: String?
    private(set) var problem: String?
    /// "Let the table go?", before it is sent.
    var asking: TableActionDTO? {
        didSet { if asking != nil { askedAt = Date() } }
    }

    /// The café was faster than "I don't need it any more": its words, in place of the usual question.
    private(set) var faster: TableMoves.Question?
    @ObservationIgnored private var askedAt = Date.distantPast
    /// "Ask for noon instead", until it is known what came of it: sent again, it is the same request.
    @ObservationIgnored private var again: (from: String, body: TableAgainBody)?
    var telling: PlanTellAsk?
    private var clock = Date()
    @ObservationIgnored private var settledAt = Date.distantPast
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private let api: APIClient

    /// `known`: what the server just said of it.
    init(id: String, known: TableRequestDTO? = nil, api: APIClient = .shared) {
        self.id = id
        self.api = api
        request = known
        readAt = known == nil ? nil : Date()
    }

    /// Its end has passed, and nobody has said yet what came of it.
    var hasEnded: Bool {
        guard let request, request.known?.waits == true, let end = request.endsAt.flatMap(StorefrontTime.date) else { return false }
        return end <= clock
    }

    /// The café answers, and holds end, while someone looks: once a minute, and more often right after an end.
    func follow() async {
        await load()
        while !Task.isCancelled {
            let end = request?.endsAt.flatMap(StorefrontTime.date).map { $0.timeIntervalSinceNow + 1 }.flatMap { $0 > 0 ? $0 : nil }
            try? await Task.sleep(for: .seconds(min(hasEnded ? 10 : 60, end ?? .infinity)))
            guard !Task.isCancelled else { return }
            clock = Date()
            if request?.known?.waits == true || request?.known == .taken || request == nil { await load() }
        }
    }

    func load() async {
        clock = Date()
        reads += 1
        let mine = reads
        do {
            let answer: TableRequestResponse = try await StorefrontAPI.send(TableRequestEndpoints.one(id: id), api: api)
            guard mine == reads, busy == nil else { return }
            show(answer.request)
            // The old table is given back already: asking again went through, or stopped halfway. Either way, once more.
            if let again, again.from == id, isOver(answer.request) { await askAgain(again.body) }
        } catch {
            guard mine == reads, !Task.isCancelled, !(error is CancellationError) else { return }
            if (error as? StorefrontFailure)?.refusal?.status == 404 { isGone = true } else { couldNotRead = true }
        }
    }

    private func show(_ new: TableRequestDTO) {
        // "Let it go" comes where "Take it" was: the second of two quick taps does nothing.
        if let request, request.state != new.state { settledAt = Date() }
        request = new
        readAt = Date()
        isGone = false
        couldNotRead = false
    }

    /// What is asked before the table is let go.
    var question: TableMoves.Question? {
        faster ?? TableMoves.question(for: .letGo, isOffer: request?.known == .otherTime)
    }

    /// Nil when the button is for the page itself to open.
    func press(_ action: TableActionDTO) {
        guard busy == nil, Date().timeIntervalSince(settledAt) > 0.5 else { return }
        if action.known == .askAgain, let at = action.at {
            let same = again.flatMap { $0.from == id && $0.body.at == at ? $0.body : nil }
            Task { await askAgain(same ?? TableAgainBody(at: at, clientRequestId: UUID().uuidString.lowercased())) }
            return
        }
        if action.known == .keepAll, let change = action.change {
            Task { await run(action) { [id, api] in await TableMoves.keep(id, change: change, api: api) } }
            return
        }
        guard let move = TableMove(action.known) else { return }
        faster = nil
        if TableMoves.question(for: move, isOffer: request?.known == .otherTime) != nil {
            asking = action
        } else {
            Task { await run(action) { [id, api] in await TableMoves.run(move, id: id, change: action.change, api: api) } }
        }
    }

    func confirmed(_ action: TableActionDTO) {
        guard busy == nil, !TableMoves.isTooSoon(after: askedAt) else { return }
        guard let move = faster == nil ? TableMove(action.known) : .letGo else { return }
        Task { await run(action) { [id, api] in await TableMoves.run(move, id: id, change: action.change, api: api) } }
    }

    private func run(_ action: TableActionDTO, _ send: () async -> TableMoves.Outcome) async {
        busy = action.kind
        problem = nil
        reads += 1
        let outcome = await send()
        busy = nil
        if let now = outcome.request { show(now) }
        settledAt = Date()
        if let confirm = outcome.confirm {
            faster = TableMoves.Question(title: confirm.title, line: confirm.line, yes: confirm.yes, no: confirm.no)
            asking = action
            return
        }
        problem = outcome.problem
        // The request has moved on another way: "Ask for noon instead" isn't sent again by itself.
        if problem == nil { again = nil }
        if let problem { UIAccessibility.post(notification: .announcement, argument: problem) }
    }

    /// The same café at the plan's new time. The old table goes back in the same step, or stays when that can't be.
    private func askAgain(_ body: TableAgainBody) async {
        guard busy == nil else { return }
        busy = TableActionDTO.Kind.askAgain.rawValue
        problem = nil
        reads += 1
        again = (id, body)
        defer {
            busy = nil
            settledAt = Date()
        }
        do {
            try await sendAgain(body)
        } catch {
            let failure = error as? StorefrontFailure
            let isNo = failure?.isPlainNo == true
            if isNo { again = nil }
            let now = await TableMoves.read(id, api: api)
            if let now { show(now) }
            if !isNo, let now, isOver(now) {
                // The old table went back, so it was asked, and only the answer was lost: the same once more brings the new one.
                try? await sendAgain(body)
                return
            }
            problem = isNo ? failure?.message(or: TableWords.didNotSend) : TableWords.unsure
        }
        if let problem { UIAccessibility.post(notification: .announcement, argument: problem) }
    }

    private func sendAgain(_ body: TableAgainBody) async throws {
        let answer: TableRequestResponse = try await StorefrontAPI.send(TableRequestEndpoints.askAgain(id: id, body), api: api)
        again = nil
        // The new request has a page of its own: this one becomes it.
        id = answer.request.id
        show(answer.request)
        PlansStoreReads.changed(planId: answer.request.planId)
    }

    private func isOver(_ request: TableRequestDTO) -> Bool {
        request.known?.waits != true && request.known != .taken
    }
}

struct TablePage: View {
    @State private var model: TablePageModel
    private let onBack: () -> Void
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(PagesOver.self) private var pages: PagesOver?
    @Environment(\.scenePhase) private var scenePhase
    /// Beside "Taken care of": its row says how the table stands.
    @Environment(\.besideList) private var besideList

    init(id: String, known: TableRequestDTO? = nil, onBack: @escaping () -> Void) {
        _model = State(initialValue: TablePageModel(id: id, known: known))
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    bar.scrolling
                    if let age { TodayAgeLine(words: age, isUpdating: false) }
                    content
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s10)
            }
            .refreshable { await model.load() }
            .readableColumnBesideFoldWhereAlone()
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.follow() }
        // The café's answer comes with a notice.
        .refreshesOnStoreChange { await model.load() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.load() } } }
        .tellsGroup($model.telling) { Task { await model.load() } }
        .modifier(AsksToLetGo(asking: $model.asking, words: model.question, isOffer: model.request?.known == .otherTime) {
            model.confirmed($0)
        })
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: model.request?.state) { before, _ in if before != nil { besideList?.itemChanged() } }
        .accessibilityIdentifier("table.screen")
    }

    private var bar: TakenCareTopBar {
        TakenCareTopBar(title: title, subtitle: place, onBack: onBack, titleScrolls: true)
    }

    private var title: String {
        model.request.map { "Table at \($0.business.name)" } ?? "Your table"
    }

    /// Which of a café's places it is.
    private var place: String? {
        model.request.flatMap { $0.location?.name == $0.business.name ? nil : $0.location?.name }
    }

    private var age: String? {
        guard model.request != nil, !NetworkMonitor.shared.isOnline, let readAt = model.readAt else { return nil }
        return NeedsYouSentences.offline(from: readAt)
    }

    @ViewBuilder private var content: some View {
        if model.isGone {
            Text("This request isn\u{2019}t here any more.")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityIdentifier("table.gone")
        } else if let request = model.request {
            if let moved = request.moved { movedLine(moved.line) }
            PlaceGroupSurface(horizontalPadding: Spacing.s5) {
                DecisionView(decision: decision(request), choice: .constant(nil)) { tap in
                    if case let .act(id, _) = tap, let action = request.actions.first(where: { $0.kind == id }) { run(action) }
                }
                .padding(.vertical, Spacing.s5)
            }
            .accessibilityIdentifier("table.\(request.state)")
        } else if model.couldNotRead {
            IdeaMessageCard(message: .init(
                title: "Couldn\u{2019}t load your table",
                line: "It may be your connection, or it may be us. Nothing has changed.",
                note: nil
            )) {
                DecisionButton(act: Decision.Act(id: "again", title: "Try again", style: .outlined)) { Task { await model.load() } }
            }
        } else {
            Shimmer(height: 220, cornerRadius: Radii.xl)
                .accessibilityLabel("Loading your table")
        }
    }

    /// "Your plan on Saturday is at noon now. This table is for 10:00 AM.", above everything else.
    private func movedLine(_ words: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.calendarClock, size: 16, strokeWidth: 2.2, color: Theme.Color.warning)
                .accessibilityHidden(true)
            Text(words)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("table.moved")
    }

    private func run(_ action: TableActionDTO) {
        switch action.known {
        case .tell:
            guard let planId = action.planId else { return }
            model.telling = PlanTellAsk(planId: planId, about: action.about ?? "table", requestId: action.requestId)
        case .change:
            guard let planId = action.planId else { return }
            open(PlanChangeAsk(startsAt: action.startsAt, atPlaces: action.place == true).link(planId: planId))
        case .elsewhere:
            WantedTable.remember(at: action.at, people: action.people, planId: action.planId)
            tabs?.openOrderBookShop()
        case .open:
            if let link = action.link { open(link) }
        default:
            model.press(action)
        }
    }

    private func open(_ link: String) {
        PagesOver.open(link, over: pages, tabs: tabs)
    }

    private func decision(_ request: TableRequestDTO) -> Decision {
        let isOnline = NetworkMonitor.shared.isOnline
        if model.hasEnded {
            return Decision(
                id: "table.ended",
                look: Self.over,
                title: "The time for this has passed",
                subtitle: request.line,
                facts: [Decision.Fact(icon: .clock, title: "We\u{2019}re checking what came of it")]
            )
        }
        let isWaiting = request.known?.waits == true
        let words = isOnline ? model.problem.flatMap { Self.unsaid($0, by: request.title) } : TableWords.offline
        return Decision(
            id: "table.\(request.state)",
            look: look(request),
            title: request.title,
            subtitle: request.line,
            facts: request.facts.enumerated().map { Decision.Fact(icon: isWaiting && $0.offset == 0 ? .clock : .info, title: $0.element) },
            note: words.map { Decision.Note(words: $0, tone: .warning, icon: isOnline ? .alertCircle : .wifiOff) },
            acts: request.actions.compactMap { act($0, isOnline: isOnline, note: request.moved?.note) },
            ifNothing: request.actions.contains { $0.known == .askAgain } ? nil : request.moved?.note
        )
    }

    private func act(_ action: TableActionDTO, isOnline: Bool, note: String?) -> Decision.Act? {
        guard let kind = action.known, kind != .keep else { return nil }
        let isBusy = model.busy == action.kind
        let sends = TableMove(kind) != nil || kind == .askAgain || kind == .keepAll
        return Decision.Act(
            id: action.kind,
            title: isBusy ? "Saving\u{2026}" : action.label,
            style: action.style == "filled" ? .filled : .outlined,
            isBusy: isBusy,
            isEnabled: model.busy == nil && (isOnline || !sends),
            note: kind == .askAgain ? note : nil
        )
    }

    /// "The hold ended today at 10:43 AM.": not again under the same words as the title.
    private static func unsaid(_ words: String, by title: String) -> String? {
        let dots = CharacterSet(charactersIn: ". ")
        return words.trimmingCharacters(in: dots) == title.trimmingCharacters(in: dots) ? nil : words
    }

    private static let over = NeedsYouLook(.clock, Theme.Color.appTextSecondary, Theme.Color.appHover)

    private func look(_ request: TableRequestDTO) -> NeedsYouLook {
        switch request.known {
        case .asked, .held, .otherTime: NeedsYouLook(.store, Theme.Color.business, Theme.Color.businessBg)
        case .taken: NeedsYouLook(.check, Theme.Color.success, Theme.Color.successBg)
        case .fellThrough: NeedsYouLook(.users, Theme.Color.warning, Theme.Color.warningBg)
        default: Self.over
        }
    }
}

/// "Let the table go?" · "Let it go" · "Keep it".
struct AsksToLetGo: ViewModifier {
    @Binding var asking: TableActionDTO?
    let words: TableMoves.Question?
    let isOffer: Bool
    let onYes: (TableActionDTO) -> Void

    func body(content: Content) -> some View {
        content.alert(
            words?.title ?? "",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            presenting: asking
        ) { action in
            Button(words?.yes ?? "", role: isOffer ? nil : .destructive) { onYes(action) }
            Button(words?.no ?? "", role: .cancel) {}
        } message: { _ in
            if let line = words?.line { Text(line) }
        }
    }
}
