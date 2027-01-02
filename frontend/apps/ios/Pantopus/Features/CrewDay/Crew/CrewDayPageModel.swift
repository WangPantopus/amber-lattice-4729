//
//  CrewDayPageModel.swift
//  Pantopus
//
//  One Crew Day for its crew: what the server says of it, and what the crew does about the whole day.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayPageModel {
    /// A home open beside the day, and what it was opened for.
    struct Opened: Hashable {
        let homeId: String
        var opens: CrewDayHomeOpening?
        /// Asked again for the same home, after its report was closed: it opens again.
        var turn = 0
    }

    enum Sheet: String, Identifiable {
        case share, confirm, move, message, late, team, past, cancel

        var id: String {
            rawValue
        }
    }

    let businessId: String
    let workStart = CrewDayWorkStart()
    let dayId: String
    private(set) var phase = CrewDayPhase<CrewDayDetailDTO>.loading
    private(set) var busy: String?
    private var readNumber = 0
    private var teamRead = 0
    private let reader = CrewDayReports.shared.asked
    private var needsConfirmationRead = false
    private var confirmationClosed = false

    private var currentReader: Bool {
        let now = CrewDayReports.shared.asked
        return reader.account != nil && reader.account == now.account && reader.session == now.session
    }

    var canAskToConfirm: Bool {
        !confirmationClosed && !needsConfirmationRead && day?.confirmHomes != nil
    }

    var opened: Opened?
    var isStopping = false
    let calendarReview = CrewDayCalendarReview()
    var problem: String?
    /// The step that was refused last.
    private(set) var problemKey: String?
    /// The home whose step was refused; nil for a step about the whole day.
    private(set) var problemAt: String?
    /// The code of a refused step at the next stop, where more than its words helps.
    private(set) var problemCode: String?
    /// What the server says is left to do about it: `new_time` or `release`.
    private(set) var problemNext: String?
    /// What came of "Running late", while a home can't be reached that day.
    var late: CrewDayDetailAnswer.Result?
    var toast: ToastMessage?
    private var sheetNumber = 0
    var sheet: Sheet? {
        didSet { if sheet != oldValue { sheetNumber += 1 } }
    }

    /// The stop whose "Problem" was pressed.
    var problemHome: CrewDayHomeDTO?
    /// The stop whose report is being written.
    var writing: CrewDayWriting?
    /// The date of the route on screen, where there are several.
    var routeDate: String?
    /// The team, for who works this route; nil until it is read.
    private(set) var team: [(id: String, name: String)]?

    /// What the page was opened for comes up by itself, once.
    private var opening: CrewDayDayOpening?

    init(businessId: String, dayId: String, opens: CrewDayDayOpening? = nil, homeId: String? = nil) {
        self.businessId = businessId
        self.dayId = dayId
        opening = opens
        opened = homeId.map { Opened(homeId: $0) }
    }

    var day: CrewDayDetailDTO? {
        currentReader ? phase.value : nil
    }

    var canReadKeptWork: Bool {
        currentReader && day == nil && CrewDayReports.shared.mayWork(on: dayId)
    }

    func load() async {
        guard busy == nil, currentReader else { return }
        readNumber += 1
        let number = readNumber
        let session = reader.session
        do {
            let day: CrewDayDetailDTO = try await CrewDayReports.shared.current {
                try await APIClient.shared.request(CrewDayCrewEndpoints.day(dayId), expectedSessionGeneration: session)
            }
            guard number == readNumber, busy == nil, !Task.isCancelled, currentReader else { return }
            guard !dayId.isEmpty, !businessId.isEmpty, day.id == dayId, day.businessUserId == businessId else { throw APIError.notFound }
            take(day)
        } catch {
            guard currentReader, !(error is CancellationError) else { return }
            if CrewDayErrors.deniesAccess(error) { return deny(error) }
            guard number == readNumber, busy == nil else { return }
            phase = .after(error, showing: phase)
        }
    }

    private func take(_ day: CrewDayDetailDTO) {
        if !day.hasRouteAccess { return showSummary(day) }
        needsConfirmationRead = false
        if sheet == .confirm, day.confirmHomes == nil || day.confirmHomes != self.day?.confirmHomes ||
            day.confirmWith != self.day?.confirmWith || day.money != self.day?.money { sheet = nil }
        // A worker's "Running late" stays open while a sent report or the clock reads the same route again.
        let isSameRoute = self.day?.canEdit == day.canEdit && self.day?.team == day.team
            && self.day?.assignedUserIds == day.assignedUserIds
        if !day.canEdit || !isSameRoute { team = nil }
        if !isSameRoute { sheet = nil }
        if sheet == .past, day != self.day { sheet = nil }
        phase = .loaded(day)
        CrewDayReports.shared.keepRoute(of: day, businessId: businessId)
        comeUp(on: day)
    }

    /// Only what the day still offers.
    private func comeUp(on day: CrewDayDetailDTO) {
        guard let asked = opening else { return }
        opening = nil
        switch asked {
        case .share: if day.can.share { open(.share) }
        case .invite: if day.canEdit, day.status == "open" { open(.past) }
        }
    }

    func open(_ next: Sheet) {
        guard let day else { return }
        if next == .confirm, !canAskToConfirm { return }
        if next == .past || next == .team, !day.canEdit { return }
        problem = nil
        problemAt = nil
        sheet = next
    }

    func confirm(_ shown: CrewDayDetailDTO, homes: Int) async {
        guard sheet == .confirm, day == shown, shown.confirmHomes == homes, canAskToConfirm else { return }
        let question = sheetNumber
        let step = CrewDayCrewEndpoints.confirm(day: dayId, homes: homes) { [weak self] in
            guard let self, !Task.isCancelled, sheetNumber == question, sheet == .confirm,
                  day == shown, canAskToConfirm, busy == "confirm" else { throw CancellationError() }
        }
        await run("confirm", step) { _ in "The day is confirmed." }
    }

    /// Going ahead early is always a fresh tap: no calendar question repeats it.
    private func send(_ endpoint: Endpoint, asksCalendar: Bool) async throws -> CrewDayDetailAnswer {
        if asksCalendar { return try await calendarReview.request(endpoint) }
        return try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
    }

    /// Runs one step about the day; `said` gives its confirmation from how many homes it reached.
    func run(
        _ key: String,
        _ endpoint: Endpoint,
        said: (@MainActor (CrewDayDetailAnswer.Result?) -> String?)? = nil
    ) async {
        guard busy == nil, let before = day, before.hasRouteAccess, currentReader else { return }
        readNumber += 1
        let number = readNumber
        busy = key
        problem = nil
        problemAt = nil
        var (isOutdated, isLost) = (false, false)
        do {
            let answer = try await send(endpoint, asksCalendar: key != "confirm")
            guard number == readNumber, currentReader else { throw CancellationError() }
            guard answer.crewDay.id == dayId, answer.crewDay.businessUserId == businessId else { throw APIError.notFound }
            if !answer.crewDay.hasRouteAccess {
                busy = nil
                return showSummary(answer.crewDay)
            }
            if !answer.crewDay.canEdit || day?.team != answer.crewDay.team { team = nil }
            phase = .loaded(answer.crewDay)
            sheet = nil
            if let words = said?(answer.result) { toast = ToastMessage(text: words, kind: .success) }
            // A home open beside the day reads again too.
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            if CrewDayErrors.deniesAccess(error) || number != readNumber || !currentReader {
                busy = nil
                if !currentReader { clearPage() } else if CrewDayErrors.deniesAccess(error) { deny(error) }
                return
            }
            problem = CrewDayErrors.message(error)
            problemKey = key
            let code = CrewDayErrors.code(error)
            // A lost reply could mean success. A fresh read and a new tap are needed before asking again.
            if key == "confirm" {
                sheet = nil
                needsConfirmationRead = true
                confirmationClosed = code == "DAY_NOT_OPEN"
            }
            isLost = CrewDayErrors.leavesOpen(error)
            isOutdated = key == "confirm" || code == "TIME_TAKEN" || isLost
        }
        busy = nil
        if isOutdated { await load() }
        if isLost { lookAfter(key, since: before) }
    }

    /// Read again after a lost answer. Where the step arrived, its sheet closes, and the page says the rest.
    private func lookAfter(_ key: String, since before: CrewDayDetailDTO) {
        guard busy == nil, problemKey == key, let day, CrewDayArrived.day(key, before, day) else { return }
        problem = nil
        sheet = nil
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }

    /// A step at the next stop, straight from the route.
    func atStop(_ key: String, _ endpoint: Endpoint, home id: String) async {
        guard busy == nil, day?.hasRouteAccess == true, currentReader else { return }
        readNumber += 1
        let number = readNumber
        busy = key
        problem = nil
        problemAt = id
        problemCode = nil
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
            guard number == readNumber, currentReader else { throw CancellationError() }
            guard answer.home.id == id, answer.home.day.id == dayId else { throw APIError.notFound }
            CrewDayReports.shared.follow([answer.home.home])
            // The same home open beside the day reads again too.
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            if let tap = CrewDayTap(key) { toast = ToastMessage(text: tap.said, kind: .success) }
        } catch {
            if CrewDayErrors.deniesAccess(error) || number != readNumber || !currentReader {
                busy = nil
                if !currentReader { clearPage() } else if CrewDayErrors.deniesAccess(error) { deny(error) }
                return
            }
            problemKey = key
            problemCode = CrewDayErrors.code(error)
            problemNext = CrewDayErrors.next(error)
            // Outside its hours the home was asked instead: nothing went wrong, and it answers by itself.
            if problemCode == "HOME_ASKED" {
                toast = ToastMessage(text: CrewDayErrors.message(error), kind: .neutral)
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            } else {
                problem = CrewDayErrors.message(error)
            }
        }
        busy = nil
        await load()
    }

    func startWork(_ home: CrewDayHomeDTO) async {
        guard let endpoint = workStart.request(home, while: {
            self.nextStop == home && self.sheet == nil && self.problemHome == nil && self.writing == nil
        }) else { return }
        await atStop("start", endpoint, home: home.id)
    }

    func tap(_ key: String, home id: String) async {
        guard let tap = CrewDayTap(key) else { return }
        await atStop(key, tap.endpoint(home: id), home: id)
    }

    /// The people picked for this route by name, or that nobody is. Nil until the team has been read.
    func workers(of day: CrewDayDetailDTO) -> String? {
        if day.assignedUserIds.isEmpty { return "Nobody picked" }
        let names = (team ?? []).filter { day.assignedUserIds.contains($0.id) }.map(\.name)
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }

    /// `quietly` for the line on the page itself: a failed read is said when the sheet asks for it.
    func readTeam(quietly: Bool = false) async {
        guard team == nil, let day, day.canEdit else { return }
        teamRead += 1
        let attempt = teamRead
        let number = readNumber
        do {
            let read: BusinessTeamMembersResponse = try await APIClient.shared
                .request(BusinessTeamEndpoints.members(businessId: businessId), expectedSessionGeneration: reader.session)
            guard attempt == teamRead, number == readNumber, day == self.day, !Task.isCancelled else { return }
            let everybody = read.members.compactMap { member in
                member.user.map { (id: $0.id, name: $0.name ?? $0.username ?? "Team member") }
            }
            let available = try await ofDaysTeam(everybody)
            guard attempt == teamRead, number == readNumber, day == self.day, !Task.isCancelled else { return }
            team = available
        } catch is CancellationError {
            return
        } catch {
            guard currentReader else { return }
            if CrewDayErrors.deniesAccess(error) {
                teamRead += 1
                team = nil
                if sheet == .team {
                    // The list alone, or the whole day: the day's own read decides.
                    sheet = nil
                    await load()
                    if self.day != nil { toast = ToastMessage(text: "We couldn't read your team.", kind: .error) }
                    return
                }
            }
            guard number == readNumber, !quietly, day == self.day else { return }
            problemAt = nil
            problem = "We couldn't read your team. Check your connection, close this and open it again."
        }
    }

    /// A day with a team takes only its people; whoever is on the day already stays on the list.
    private func ofDaysTeam(_ everybody: [(id: String, name: String)]) async throws -> [(id: String, name: String)] {
        guard let day, let its = day.team else { return everybody }
        let page: CrewDayTeamsDTO = try await APIClient.shared.request(
            CrewDayTeamEndpoints.teams(businessId: businessId), expectedSessionGeneration: reader.session
        )
        guard page.on, let members = page.teams.first(where: { $0.id == its.id })?.people else { throw APIError.notFound }
        let may = Set(members.map(\.id)).union(day.assignedUserIds)
        return everybody.filter { may.contains($0.id) }
    }

    // MARK: The route

    /// The route on screen: the date picked, else the first with work left.
    var route: CrewDayDetailDTO.Route? {
        guard let day else { return nil }
        return day.routes.first { $0.date == routeDate } ?? day.routes.first { $0.done < $0.total } ?? day.routes.first
    }

    /// The day is here: its route shows, with the addresses the server opened.
    var isOnDay: Bool {
        guard let day, day.hasRouteAccess else { return false }
        return day.status == "in_progress" || day.routes.contains { $0.stops.contains { $0.address != nil } }
    }

    /// What was refused at a home that isn't the next stop any more, with its name: "This home" is said of that one, never of the next.
    var problemElsewhere: String? {
        guard let problem, let problemAt, problemAt != nextStop?.id else { return nil }
        let homes = (route?.stops ?? []) + (route?.offRoute ?? []) + (phase.value?.groups.flatMap(\.homes) ?? [])
        return homes.first { $0.id == problemAt }.map { "\($0.shownName): \(problem)" } ?? problem
    }

    /// The first home still to be worked on, on the day itself.
    var nextStop: CrewDayHomeDTO? {
        guard isOnDay else { return nil }
        return route?.stops.first { home in
            // One whose finished report is still on this phone is behind the worker already.
            // One that was stopped here asks for nothing more until the server has the stop.
            CrewDayReports.shared.report(of: home.id)?.stage != .waiting && !CrewDayReports.shared.stops.waits(home.id)
                && home.actions.contains { CrewDayPageModel.steps.contains($0.key) }
        }
    }

    /// The steps of a visit, one after the other. A home that was skipped is last on the route, until there is a way in.
    static let steps: Set<String> = ["on_the_way", "start", "done", "access_restored"]

    /// Homes whose work stopped stay in sight: who was told, whether to wait, and what is still missing.
    var stopped: [CrewDayHomeDTO] {
        isOnDay ? (route?.stops ?? []).filter(\.isStopped) : []
    }

    /// The homes by what they need; on the day a stop is in the route above, listed once.
    var groups: [CrewDayDetailDTO.Group] {
        guard let day else { return [] }
        let listed = isOnDay ? Set(((route?.stops ?? []) + (route?.offRoute ?? [])).map(\.id)) : []
        return day.groups.compactMap { group in
            var group = group
            group.homes.removeAll { listed.contains($0.id) }
            return group.homes.isEmpty ? nil : group
        }
    }

    func move(_ home: CrewDayHomeDTO, by steps: Int) async {
        guard var ids = route?.stops.map(\.id), let from = ids.firstIndex(of: home.id), ids.indices.contains(from + steps) else { return }
        ids.swapAt(from, from + steps)
        await run("order", CrewDayCrewEndpoints.order(day: dayId, homeIds: ids))
    }
}

extension CrewDayPageModel {
    /// The usual reading while a sheet is open. What is typed or picked there stays as it is: only a refusal, or less than
    /// this reader could see before, changes the page.
    func check() async {
        guard busy == nil, currentReader, let shown = day else { return }
        let number = readNumber
        do {
            let now: CrewDayDetailDTO = try await CrewDayReports.shared.current {
                try await APIClient.shared.request(CrewDayCrewEndpoints.day(self.dayId), expectedSessionGeneration: self.reader.session)
            }
            guard number == readNumber, busy == nil, !Task.isCancelled, currentReader else { return }
            guard now.id == dayId, now.businessUserId == businessId else { return deny(APIError.notFound) }
            if !now.hasRouteAccess || (shown.canEdit && !now.canEdit) || (shown.money != nil && now.money == nil) {
                readNumber += 1
                take(now)
            }
        } catch {
            if currentReader, CrewDayErrors.deniesAccess(error) { deny(error) }
        }
    }

    func past(for shown: CrewDayDetailDTO) async throws -> CrewDayPastDTO {
        guard sheet == .past, shown.canEdit, day == shown else { throw CancellationError() }
        let question = sheetNumber
        do {
            let page: CrewDayPastDTO = try await APIClient.shared.request(
                CrewDayCrewEndpoints.past(day: dayId), expectedSessionGeneration: reader.session
            )
            guard sheetNumber == question, day == shown, !Task.isCancelled else { throw CancellationError() }
            return page
        } catch {
            if currentReader, CrewDayErrors.deniesAccess(error) { deny(error) }
            throw error
        }
    }

    /// The business day is still readable, but no home, pending action or previously selected detail is.
    private func showSummary(_ summary: CrewDayDetailDTO) {
        clearPage()
        phase = .loaded(summary)
        CrewDayReports.shared.keepRoute(of: summary, businessId: businessId)
    }

    private func deny(_ error: any Error) {
        clearPage()
        if currentReader { CrewDayReports.shared.forgetRoute(of: dayId) }
        phase = .after(error, showing: .loading)
    }

    func closeIfAffected(_ refusal: CrewDayAccessLoss) {
        switch refusal {
        case let .day(id): guard id == dayId else { return }
        case let .route(id): guard id == dayId, day?.hasRouteAccess != false else { return }
        case let .home(id):
            guard let day else { return }
            let homes = day.groups.flatMap(\.homes) + day.routes.flatMap { $0.stops + $0.offRoute }
            guard homes.contains(where: { $0.id == id }) else { return }
        }
        clearPage()
    }

    func clearPage() {
        readNumber += 1
        calendarReview.answer(false)
        phase = .gone
        workStart.moved()
        opened = nil
        isStopping = false
        routeDate = nil
        problemAt = nil
        problemCode = nil
        problemNext = nil
        problemKey = nil
        toast = nil
        opening = nil
        sheet = nil
        problemHome = nil
        writing = nil
        late = nil
        problem = nil
        team = nil
    }
}
