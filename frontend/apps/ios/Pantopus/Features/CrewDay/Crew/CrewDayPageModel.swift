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
    private let session = AuthManager.shared.requestSessionGeneration
    private var needsConfirmationRead = false
    private var confirmationClosed = false

    var canAskToConfirm: Bool {
        !confirmationClosed && !needsConfirmationRead
    }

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
    var sheet: Sheet?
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

    init(businessId: String, dayId: String, opens: CrewDayDayOpening? = nil) {
        self.businessId = businessId
        self.dayId = dayId
        opening = opens
    }

    var day: CrewDayDetailDTO? {
        phase.value
    }

    private var tripReader: CrewDayAsked?

    var tripLines: [String] {
        guard tripReader == CrewDayReports.shared.asked, let day, day.id == dayId, day.businessUserId == businessId,
              day.canEdit, let worth = day.form.worth, !worth.isEmpty else { return [] }
        return day.form.worthText ?? []
    }

    func load() async {
        guard busy == nil, session == CrewDayReports.shared.asked.session else { return }
        readNumber += 1
        let number = readNumber
        let session = session
        do {
            let day: CrewDayDetailDTO = try await CrewDayReports.shared.current {
                try await APIClient.shared.request(CrewDayCrewEndpoints.day(dayId), expectedSessionGeneration: session)
            }
            guard number == readNumber, busy == nil, !Task.isCancelled, session == CrewDayReports.shared.asked.session else { return }
            guard day.id == dayId, day.businessUserId == businessId else { throw APIError.notFound }
            needsConfirmationRead = false
            phase = .loaded(day)
            if day.hasTripConditions, case .confirm = sheet { sheet = nil }
            CrewDayReports.shared.keepRoute(of: day, businessId: businessId)
            let reader = CrewDayReports.shared.asked
            tripReader = busy == nil && day.canEdit && reader.account != nil ? reader : nil
            comeUp(on: day)
        } catch {
            guard session == CrewDayReports.shared.asked.session, !(error is CancellationError) else { return }
            if CrewDayErrors.deniesAccess(error) { return deny(error) }
            guard number == readNumber, busy == nil else { return }
            tripReader = nil
            phase = .after(error, showing: phase)
        }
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
        problem = nil
        problemAt = nil
        sheet = next
    }

    /// Runs one step about the day; `said` gives its confirmation from how many homes it reached.
    func run(
        _ key: String,
        _ endpoint: Endpoint,
        said: (@MainActor (CrewDayDetailAnswer.Result?) -> String?)? = nil
    ) async {
        guard busy == nil, day != nil, session == CrewDayReports.shared.asked.session else { return }
        readNumber += 1
        let number = readNumber
        busy = key
        problem = nil
        problemAt = nil
        var isOutdated = false
        do {
            let answer: CrewDayDetailAnswer = if key == "confirm" {
                try await APIClient.shared.request(endpoint, expectedSessionGeneration: session)
            } else {
                try await calendarReview.request(endpoint)
            }
            guard number == readNumber, session == CrewDayReports.shared.asked.session else { throw CancellationError() }
            guard answer.crewDay.id == dayId, answer.crewDay.businessUserId == businessId else { throw APIError.notFound }
            phase = .loaded(answer.crewDay)
            sheet = nil
            if let words = said?(answer.result) { toast = ToastMessage(text: words, kind: .success) }
            // A home open beside the day reads again too.
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            if CrewDayErrors.deniesAccess(error) || number != readNumber {
                busy = nil
                if CrewDayErrors.deniesAccess(error) { deny(error) }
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
            isOutdated = key == "confirm" || code == "TIME_TAKEN"
        }
        busy = nil
        if isOutdated { await load() }
    }

    /// A step at the next stop, straight from the route.
    func atStop(_ key: String, _ endpoint: Endpoint, home id: String) async {
        guard busy == nil, day != nil, session == CrewDayReports.shared.asked.session else { return }
        readNumber += 1
        let number = readNumber
        busy = key
        problem = nil
        problemAt = id
        problemCode = nil
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: session)
            guard number == readNumber, session == CrewDayReports.shared.asked.session else { throw CancellationError() }
            guard answer.home.id == id, answer.home.day.id == dayId else { throw APIError.notFound }
            CrewDayReports.shared.follow([answer.home.home])
            // The same home open beside the day reads again too.
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            if let tap = CrewDayTap(key) { toast = ToastMessage(text: tap.said, kind: .success) }
        } catch {
            if CrewDayErrors.deniesAccess(error) || number != readNumber {
                busy = nil
                if CrewDayErrors.deniesAccess(error) { deny(error) }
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
        guard team == nil, day?.canEdit == true else { return }
        let number = readNumber
        do {
            let read: BusinessTeamMembersResponse = try await APIClient.shared
                .request(BusinessTeamEndpoints.members(businessId: businessId))
            let everybody = read.members.compactMap { member in
                member.user.map { (id: $0.id, name: $0.name ?? $0.username ?? "Team member") }
            }
            let available = await ofDaysTeam(everybody)
            guard number == readNumber, day?.canEdit == true, session == CrewDayReports.shared.asked.session else { return }
            team = available
        } catch is CancellationError {
            return
        } catch {
            if quietly { return }
            problemAt = nil
            problem = "We couldn't read your team. Check your connection, close this and open it again."
        }
    }

    /// A day with a team takes only its people; whoever is on the day already stays on the list.
    private func ofDaysTeam(_ everybody: [(id: String, name: String)]) async -> [(id: String, name: String)] {
        guard let day, let its = day.team else { return everybody }
        let page: CrewDayTeamsDTO? = try? await APIClient.shared.request(CrewDayTeamEndpoints.teams(businessId: businessId))
        guard let members = page?.teams.first(where: { $0.id == its.id })?.people else { return everybody }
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
        guard let day else { return false }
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
    private func deny(_ error: any Error) {
        clearPage()
        if session == CrewDayReports.shared.asked.session { CrewDayReports.shared.forgetRoute(of: dayId) }
        phase = .after(error, showing: .loading)
    }

    func closeIfAffected(_ refusal: CrewDayAccessLoss) {
        switch refusal {
        case let .day(id): guard id == dayId else { return }
        case let .home(id):
            guard let day else { return }
            let homes = day.groups.flatMap(\.homes) + day.routes.flatMap { $0.stops + $0.offRoute }
            guard homes.contains(where: { $0.id == id }) else { return }
        }
        clearPage()
    }

    func clearPage() {
        readNumber += 1
        phase = .gone
        tripReader = nil
        opening = nil
        sheet = nil
        problemHome = nil
        writing = nil
        late = nil
        problem = nil
        team = nil
        calendarReview.answer(false)
    }
}
