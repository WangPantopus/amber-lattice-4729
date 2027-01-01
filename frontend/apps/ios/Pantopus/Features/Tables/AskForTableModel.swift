//
//  AskForTableModel.swift
//  Pantopus
//
//  "Ask for a table" on a café's page (contract 15, section 6.2): when, and for how many; then exactly what the café will
//  see and until when it can answer. Nothing goes to the café before the last tap, and the same request twice asks once.
//

import Foundation
import Observation

/// The café a table is asked for at.
struct TableAskTarget: Identifiable, Hashable {
    let businessId: String
    let businessName: String
    let places: [TablePlacesResponse.Place]

    var id: String {
        businessId
    }
}

@Observable
@MainActor
final class AskForTableModel {
    static let fewest = 2
    static let most = 20
    static let daysAhead = 30

    /// What the last step shows, and what it sends.
    struct Step: Equatable {
        let ask: TableAskBody
        let page: TablePreviewDTO
    }

    let target: TableAskTarget
    /// Their own plans that could still get a table: offered first, so nothing has to be chosen twice.
    private(set) var plans: [PlanCardDTO] = []
    /// Nil: another day or time.
    var planId: String? {
        didSet {
            guard planId != oldValue else { return }
            problem = nil
            leftPlan = planId == nil
            if let plan, !hasChosenPeople { people = min(Self.most, max(Self.fewest, plan.goingCount + 1)) }
        }
    }

    var placeId: String {
        didSet {
            problem = nil
            keepTime(from: oldValue)
        }
    }

    var at: Date {
        didSet {
            problem = nil
            hasChosenTime = true
        }
    }

    private(set) var people = AskForTableModel.fewest {
        didSet { problem = nil }
    }

    /// The number set by hand: it stays, whichever plan is picked or comes in later.
    var chosenPeople: Int {
        get { people }
        set {
            people = newValue
            hasChosenPeople = true
        }
    }

    private(set) var step: Step?
    private(set) var isBusy = false
    private(set) var problem: String?
    /// It may have arrived: until that is known only the same request can go again, also after closing the sheet.
    private(set) var isUnsure = false
    /// The request, once it was asked: its page opens.
    private(set) var asked: TableRequestDTO?
    @ObservationIgnored private var hasChosenTime = false
    @ObservationIgnored private var hasChosenPeople = false
    @ObservationIgnored private var movedAt = Date.distantPast
    @ObservationIgnored private let api: APIClient

    /// What it is opened with from a plan's own page: that plan, its time and its people.
    @ObservationIgnored private let given: WantedTable.Wanted?
    /// From a plan's own row, which says it all already: what the café would see comes first, not the form.
    private(set) var isOpening = false
    @ObservationIgnored private var hasOpened = false

    /// "Another day or time" was picked.
    @ObservationIgnored private var leftPlan = false

    init(target: TableAskTarget, given: WantedTable.Wanted? = nil, api: APIClient = .shared) {
        self.target = target
        self.given = given
        self.api = api
        isOpening = given != nil
        placeId = target.places.first?.id ?? ""
        at = Self.nextEvening(in: target.places.first?.timeZone)
    }

    var place: TablePlacesResponse.Place? {
        target.places.first { $0.id == placeId } ?? target.places.first
    }

    var plan: PlanCardDTO? {
        plans.first { $0.id == planId }
    }

    /// The café's own clock: every time on this sheet is by it.
    var calendar: Calendar {
        Self.calendar(of: place)
    }

    private static func calendar(of place: TablePlacesResponse.Place?) -> Calendar {
        var calendar = Calendar.current
        if let zone = place.flatMap({ TimeZone(identifier: $0.timeZone) }) { calendar.timeZone = zone }
        return calendar
    }

    /// Another of the café's places, by another clock: 6:00 PM stays 6:00 PM.
    private func keepTime(from oldPlace: String) {
        let before = Self.calendar(of: target.places.first { $0.id == oldPlace })
        guard before.timeZone != calendar.timeZone else { return }
        let parts = before.dateComponents([.year, .month, .day, .hour, .minute], from: at)
        let wasChosen = hasChosenTime
        if let same = calendar.date(from: parts) { at = same }
        hasChosenTime = wasChosen
    }

    var hasOtherClock: Bool {
        calendar.timeZone.secondsFromGMT(for: at) != TimeZone.current.secondsFromGMT(for: at)
    }

    var days: ClosedRange<Date> {
        Date()...Date().addingTimeInterval(TimeInterval(Self.daysAhead) * 86400)
    }

    /// Tomorrow at 6:00 PM by the café's clock.
    private static func nextEvening(in zone: String?) -> Date {
        var calendar = Calendar.current
        if let zone = zone.flatMap(TimeZone.init(identifier:)) { calendar.timeZone = zone }
        let day = calendar.date(byAdding: .day, value: 1, to: Date()) ?? Date()
        return calendar.date(bySettingHour: 18, minute: 0, second: 0, of: day) ?? day
    }

    /// Their plans, and what another café couldn't do. What they chose meanwhile stays.
    func open() async {
        let wanted = given ?? WantedTable.now
        if let wanted, !hasChosenTime {
            at = wanted.at
            people = wanted.people
        }
        if given != nil, !hasOpened {
            hasOpened = true
            await look()
        }
        isOpening = false
        // Why it can't be asked stays under what comes in now.
        let said = problem
        defer { if let said, step == nil { problem = said } }
        let answer: MyPlansResponse? = PlansFlags.shared.plans ? try? await api.request(PlansEndpoints.mine()) : nil
        let latest = Date().addingTimeInterval(TimeInterval(Self.daysAhead) * 86400)
        let mine = (answer?.hosting ?? []).filter { plan in
            guard let start = plan.startsAtDate else { return false }
            return !plan.isBusiness && plan.state == .upcoming && plan.placeKind == .publicPlace && start > Date() && start < latest
        }
        // One brought along from another café is among them, however far down it is.
        let brought = mine.filter { $0.id == wanted?.planId }
        plans = Array((brought + mine.filter { $0.id != wanted?.planId }).prefix(3))
        guard planId == nil, wanted != nil || !hasChosenTime else { return }
        if let wanted {
            planId = brought.first?.id ?? planId
            if !hasChosenPeople { people = wanted.people }
        } else {
            planId = plans.first?.id
        }
    }

    /// "Next": what the café would see. No one is asked yet.
    func look() async {
        guard !isBusy, let place else { return }
        let when = plan?.startsAt ?? ISO8601DateFormatter().string(from: at)
        // The one this was opened from is known also where their plans couldn't be read, while its time stands.
        let forPlan = plan?.id ?? (leftPlan || given?.at != at ? nil : given?.planId)
        var ask = TableAskBody(businessId: target.businessId, locationId: place.id, at: when, people: people, planId: forPlan)
        isBusy = true
        problem = nil
        defer { isBusy = false }
        do {
            let page: TablePreviewDTO = try await StorefrontAPI.send(TableRequestEndpoints.preview(ask), api: api)
            ask.clientRequestId = UUID().uuidString.lowercased()
            step = Step(ask: ask, page: page)
            movedAt = Date()
        } catch {
            problem = (error as? StorefrontFailure)?.refusal?.message ?? "We couldn\u{2019}t check that just now. Try again."
        }
    }

    func tapped(_ tap: DecisionTap) {
        guard case let .act(id, _) = tap, !isBusy, Date().timeIntervalSince(movedAt) > 0.5 else { return }
        if id == "ask" {
            Task { await send() }
        } else if !isUnsure {
            step = nil
            problem = nil
            movedAt = Date()
        }
    }

    private func send() async {
        guard let step else { return }
        isBusy = true
        problem = nil
        defer {
            isBusy = false
            movedAt = Date()
        }
        do {
            let answer: TableRequestResponse = try await StorefrontAPI.send(TableRequestEndpoints.ask(step.ask), api: api)
            isUnsure = false
            WantedTable.forget()
            PlansStoreReads.changed(planId: step.ask.planId)
            asked = answer.request
        } catch let failure as StorefrontFailure where failure.isPlainNo {
            // A clear no: back to the day and the time.
            isUnsure = false
            self.step = nil
            problem = failure.message(or: TableWords.didNotSend)
        } catch {
            isUnsure = true
            TableAsks.keep(self)
        }
    }

    /// What the café would see, as every decision is asked.
    func decision(_ step: Step) -> Decision {
        let isOnline = NetworkMonitor.shared.isOnline
        var note: Decision.Note?
        if !isOnline {
            note = Decision.Note(words: "You\u{2019}re offline. No one is asked.", tone: .warning, icon: .wifiOff)
        } else if isUnsure, !isBusy {
            note = Decision.Note(words: TableWords.maybeAsked, tone: .warning, icon: .alertCircle)
        }
        return Decision(
            id: "askTable.sees",
            look: NeedsYouLook(.store, Theme.Color.business, Theme.Color.businessBg),
            title: step.page.title,
            subtitle: step.page.line,
            facts: [
                Decision.Fact(icon: .eye, title: step.page.seesLine),
                Decision.Fact(icon: .clock, title: step.page.answerLine, line: step.page.thenLine)
            ],
            note: note,
            acts: [
                Decision.Act(
                    id: "ask",
                    title: isBusy ? "Asking\u{2026}" : "Ask \(target.businessName)",
                    isBusy: isBusy,
                    isEnabled: isOnline
                ),
                Decision.Act(
                    id: "back",
                    title: given == nil ? "Change the time" : "Change the time or the number",
                    style: .quiet,
                    isEnabled: !isBusy && !isUnsure
                )
            ],
            ifNothing: isUnsure || isBusy ? nil : step.page.nothingLine
        )
    }
}

/// One for each café while the app runs, so a request nobody can tell about goes on with its own id.
@MainActor
enum TableAsks {
    private static var unsure: [String: AskForTableModel] = [:]

    static func model(for target: TableAskTarget, given: WantedTable.Wanted? = nil) -> AskForTableModel {
        if let kept = unsure[target.id], kept.isUnsure { return kept }
        return AskForTableModel(target: target, given: given)
    }

    static func keep(_ model: AskForTableModel) {
        unsure[model.target.id] = model
    }

    static func signedOut() {
        unsure = [:]
        WantedTable.forget()
    }
}
