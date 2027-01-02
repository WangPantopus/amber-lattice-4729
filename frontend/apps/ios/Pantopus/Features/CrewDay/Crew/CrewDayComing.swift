//
//  CrewDayComing.swift
//  Pantopus
//
//  The stops of a worker who never opened the day, from the list of their own stops: enough to stop work, call the manager and
//  write a report without a signal. A list replaces what it speaks for, and only that. A stop that was pressed is never held
//  back by it, whatever it says.
//

import Foundation

extension CrewDayWork {
    /// From a page that is open, by the name it shows.
    init(_ home: CrewDayHomeDTO, dayId: String, asked: [String]) {
        self.init(homeId: home.id, dayId: dayId, place: home.shownName, asked: Self.lines(asked, with: home), label: home.label)
        onDay = OnDay(home.onDay)
        proofNeeded = home.proofNeeded
    }

    /// What was agreed, then the extras the home took, each once: what a report is ticked by.
    static func lines(_ agreed: [String], with home: CrewDayHomeDTO) -> [String] {
        let all = agreed + home.extras.filter { $0.state != "released" }.map(\.label)
        return all.enumerated().filter { index, line in !line.isEmpty && all.firstIndex(of: line) == index }.map(\.element)
    }

    /// Nothing but codes: "Stop 3", and what may be done there on its day.
    init(_ stop: CrewDayMyStopsDTO.Stop, times: OnDay) {
        self.init(
            homeId: stop.id,
            dayId: stop.dayId,
            place: "Stop \(stop.number)",
            asked: [],
            label: "Stop \(stop.number)",
            isComing: true
        )
        read(stop, times: times)
    }

    /// How it stands now, by the list. The words of a page that was opened stay.
    mutating func read(_ stop: CrewDayMyStopsDTO.Stop, times: OnDay) {
        isStarted = stop.state == "started"
        isSkipped = stop.state == "skipped"
        mayStop = !stop.stop.isEmpty
        mayReport = times.report
        onDay = times
        codes = stop.work
    }

    func opened(as home: CrewDayHomeDTO) -> CrewDayWork {
        CrewDayWork(
            homeId: homeId,
            dayId: dayId,
            place: "\(place), \(home.label)",
            details: home.details,
            asked: [],
            label: home.label,
            codes: codes
        )
    }

    private static let more = ["add_ons": "Extras were booked too", "extra_work": "Extra work was approved"]

    /// Under the kind of work, in the app's own words; they are nothing to tick.
    @MainActor var notes: [String] {
        guard isLate || isComing == true, let codes else { return [] }
        let kinds = Set(CrewDayAskModel.services.map(\.key))
        let known = codes.compactMap { Self.more[$0] }
        let isAllKnown = codes.allSatisfy { kinds.contains($0) || Self.more[$0] != nil }
        return isAllKnown ? known : known + ["More agreed. Open this stop with a signal to read it."]
    }

    /// One line about it under its name.
    @MainActor var line: String? {
        if let details { return details }
        let words = isComing == true ? ticks + notes : []
        return words.isEmpty ? nil : words.joined(separator: ". ")
    }
}

extension CrewDayWork.OnDay {
    init?(_ stop: CrewDayMyStopsDTO.Stop) {
        guard let from = StorefrontTime.date(stop.from), let until = StorefrontTime.date(stop.until) else { return nil }
        let isAhead = Date() < from
        // The evening before nothing can be reported yet; without a signal it can from its own midnight on.
        let mayReport = ["now", "late", "access"].contains(stop.report) || (isAhead && !["done", "no"].contains(stop.report))
        self.init(from: from, until: until, isAhead: isAhead, report: mayReport, reasons: stop.stop)
    }
}

extension CrewDayKeptRoute {
    /// What is kept once this list was read: every home of this crew and this person that the list speaks for is as it says, or gone.
    static func after(
        _ list: CrewDayMyStopsDTO,
        of businessId: String,
        account: String,
        kept routes: [CrewDayKeptRoute]
    ) -> [CrewDayKeptRoute] {
        guard let end = StorefrontTime.date(list.completeUntil) else { return routes }
        let said = Dictionary(list.stops.compactMap { stop in CrewDayWork.OnDay(stop).map { (stop.id, (stop, $0)) } }) { first, _ in first }
        var held: Set<String> = []
        var next = routes.map { route in
            guard route.account == account, route.businessId == businessId else { return route }
            let stops = route.stops.compactMap { kept -> CrewDayWork? in
                // Opened days ahead, and not in this list yet.
                if let from = kept.onDay?.from, from >= end { return kept }
                guard let (stop, times) = said[kept.homeId] else { return nil }
                held.insert(kept.homeId)
                if kept.isComing == true { return CrewDayWork(stop, times: times) }
                var kept = kept
                kept.read(stop, times: times)
                return kept
            }
            // A day the list doesn't speak for keeps its own number.
            let isSpokenFor = route.stops.contains { ($0.onDay?.from ?? .distantPast) < end }
            return route.with(stops, manager: isSpokenFor ? list.contact : route.manager)
        }
        for stop in list.stops where !held.contains(stop.id) {
            // One whose day is over is only for whoever had opened it.
            guard let (_, times) = said[stop.id], times.until > Date() else { continue }
            let work = CrewDayWork(stop, times: times)
            if let at = next.firstIndex(where: { $0.account == account && $0.dayId == stop.dayId && $0.date == stop.date }) {
                next[at] = next[at].with(next[at].stops + [work], manager: list.contact)
            } else {
                next.append(.init(
                    account: account,
                    businessId: businessId,
                    dayId: stop.dayId,
                    date: stop.date,
                    stops: [work],
                    manager: list.contact
                ))
            }
        }
        return next
    }
}

extension CrewDayReports {
    /// This worker's stops at a crew, just read.
    func heard(_ list: CrewDayMyStopsDTO, of businessId: String, asked: CrewDayAsked) {
        guard let account, asked == self.asked else { return }
        keepRoutes(CrewDayKeptRoute.after(list, of: businessId, account: account, kept: routes))
    }

    /// Asks each crew whose homes are kept here anew. A read that failed changes nothing; only "not on this team" takes them away.
    func askAnew() async {
        guard let account else { return }
        for businessId in Set(routes.filter { $0.account == account }.compactMap(\.businessId)) {
            let asked = asked
            // A 404 keeps its words here: only the code says that they aren't on the team, an older server says 404 too.
            guard let answer = try? await APIClient.shared.requestDataResponse(
                CrewDayCrewEndpoints.myStops(businessId: businessId), includingNotFound: true
            ), asked == self.asked else { continue }
            if answer.response.statusCode == 404 {
                let code = try? JSONDecoder().decode(MoneyErrorBody.self, from: answer.data).code
                if code == "NOT_ON_TEAM" {
                    losses += 1
                    keepRoutes(routes.filter { $0.account != account || $0.businessId != businessId })
                }
            } else if let read = try? JSONDecoder().decode(CrewDayMyStopsAnswer.self, from: answer.data) {
                heard(read.myStops, of: businessId, asked: asked)
            }
        }
    }

    /// Whether a report may go, asked before a photo leaves this phone.
    enum Leave {
        case goes, waits, done
        /// None is taken any more, and whether the home is theirs at all.
        case over, gone
        /// Not now, and why.
        case stays(String)
    }

    func leave(for homeId: String) async throws -> Leave {
        do {
            let answer: CrewDayMayReportDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.mayReport(home: homeId))
            return switch answer.report {
            case "now", "late": .goes
            case "done": .done
            case "access": .stays("\(CrewDaySkippedWords.title). \(CrewDaySkippedWords.words)")
            case "no": answer.mine ? .over : .gone
            default: .waits
            }
        } catch APIError.notFound {
            // A server from before this question never says so about a home. It is asked by the home's own page, as before.
            _ = try await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId), as: CrewDayHomeAnswer.self)
            return .goes
        }
    }
}
