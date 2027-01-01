//
//  CrewDayHomeModel.swift
//  Pantopus
//
//  One home for its crew: what it needs, its private conversation, and every step of its visit.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayHomeModel {
    /// The steps that ask for more than a press.
    enum Step: String, Identifiable {
        case quote, decline, release, newTime = "new_time", onTheWay = "on_the_way", cantGetIn = "cant_get_in"
        /// One more photo while a price is worked out, and a home that asks for another day.
        case askPhoto = "ask_photo", agreeDate = "agree_date", keepDate = "keep_date"

        var id: String {
            rawValue
        }
    }

    /// What lies over the page.
    enum Sheet: Hashable, Identifiable {
        case step(Step)
        /// "Report the work done". What it makes is kept on this phone and sent from there (`CrewDayReports`).
        case finish
        /// "What's the problem?"
        case problem
        /// Extra work, with its price for the household or without one for a manager.
        case extra(prices: Bool)
        /// "What was done?", on stopped work.
        case stopReport
        /// Damage that was there before the crew came.
        case damage
        /// The crew's answer to a report.
        case answer(CrewDayCaseStep)

        var id: Self {
            self
        }
    }

    let homeId: String
    private let openedFor = CrewDayReports.shared.asked
    private(set) var phase = CrewDayPhase<CrewDayHomePageDTO>.loading
    private(set) var busy: String?
    var problem: String?
    /// The code of the last refusal, where more than its words helps.
    private(set) var problemCode: String?
    /// What the server says is left to do about it: `new_time` or `release`.
    private(set) var problemNext: String?
    var toast: ToastMessage?
    var sheet: Sheet?
    /// What the page was opened for comes up by itself, once.
    private var opening: CrewDayHomeOpening?

    init(homeId: String, opens: CrewDayHomeOpening?) {
        self.homeId = homeId
        opening = opens
    }

    var page: CrewDayHomePageDTO? {
        guard let home = phase.value, canShow(home) else { return nil }
        return home
    }

    private func canShow(_ home: CrewDayHomePageDTO) -> Bool {
        home.id == homeId && CrewDayReports.shared.mayWork(on: home.day.id, since: openedFor)
    }

    func closeIfAffected(_ refusal: CrewDayAccessLoss) {
        switch refusal {
        case let .day(id), let .route(id): guard phase.value?.day.id == id else { return }
        case let .home(id): guard homeId == id else { return }
        }
        clearPage()
    }

    func clearPage() {
        phase = .gone
        sheet = nil
        problem = nil
        opening = nil
        toast = nil
    }

    func load() async {
        guard busy == nil else { return }
        do {
            let answer: CrewDayHomeAnswer = try await CrewDayReports.shared.current {
                try await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId))
            }
            guard busy == nil, !Task.isCancelled else { return }
            guard canShow(answer.home) else { return clearPage() }
            CrewDayReports.shared.heard(manager: answer.home.home.managerPhone, dayId: answer.home.day.id)
            let before = page?.home.state
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            // The household answered: the route beside this page reads again too.
            if let before, before != answer.home.home.state {
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            }
        } catch is CancellationError {
            return
        } catch {
            switch error as? APIError {
            case .forbidden, .notFound: CrewDayReports.shared.lost(home: homeId)
            default: break
            }
            phase = .after(error, showing: phase)
        }
        if let asked = opening, let page {
            opening = nil
            start(asked, on: page)
        }
    }

    /// Only what the server still offers for this home.
    func start(_ asked: CrewDayHomeOpening, on page: CrewDayHomePageDTO) {
        let steps: [CrewDayHomeOpening: String] = [
            .report: "done", .cantGetIn: "cant_get_in", .newTime: "new_time", .release: "release", .stopReport: "stop_report"
        ]
        sheet = nil
        if asked == .damage, page.home.offers("stop") { return open(.damage) }
        // Extra work is priced by whoever may, and told to them by everybody else.
        let keys = asked == .extra ? ["extra", "extra_note"] : [steps[asked]].compactMap { $0 }
        guard let key = keys.first(where: { key in page.home.actions.contains { $0.key == key } }) else { return }
        perform(key)?()
    }

    func open(_ next: Step) {
        problem = nil
        sheet = .step(next)
    }

    func open(_ next: CrewDayCaseStep) {
        problem = nil
        sheet = .answer(next)
    }

    func openExtra(prices: Bool) {
        open(.extra(prices: prices))
    }

    func open(_ next: Sheet) {
        problem = nil
        sheet = next
    }

    func close() {
        sheet = nil
    }

    /// `said` where the words depend on what the server made of it.
    func run(
        _ key: String,
        _ endpoint: Endpoint,
        done: String? = nil,
        said: (@MainActor (CrewDayHomePageDTO) -> String)? = nil
    ) async {
        guard busy == nil, page != nil else { return }
        busy = key
        problem = nil
        problemCode = nil
        defer { busy = nil }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: openedFor.session)
            guard canShow(answer.home), page != nil else { return }
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            sheet = nil
            if let words = said?(answer.home) ?? done { toast = ToastMessage(text: words, kind: .success) }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            problemCode = CrewDayErrors.code(error)
            problemNext = CrewDayErrors.next(error)
            // Outside its hours the home was asked instead: nothing went wrong, and it answers by itself.
            if problemCode == "HOME_ASKED" {
                sheet = nil
                toast = ToastMessage(text: CrewDayErrors.message(error), kind: .neutral)
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            } else {
                problem = CrewDayErrors.message(error)
            }
            if ["CHANGED", "HOME_ASKED", "ASK_CLOSED", "ALREADY_ASKED", "NOT_ASKABLE", "TIME_TAKEN"].contains(problemCode) {
                let now: CrewDayHomeAnswer? = try? await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId))
                if let now, canShow(now.home), page != nil { phase = .loaded(now.home) }
            }
        }
    }

    /// Answers what went wrong, or nil.
    func send(_ text: String) async -> String? {
        do {
            guard page != nil else { return "Check the home again." }
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.message(home: homeId, text: text), expectedSessionGeneration: openedFor.session
            )
            guard canShow(answer.home), page != nil else { return "Check the home again." }
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return nil
        } catch {
            return CrewDayErrors.message(error)
        }
    }

    /// What an action of the server's does here; nil for one this app doesn't know, which is left out.
    func perform(_ key: String) -> (@MainActor () -> Void)? {
        if let step = Step(rawValue: key) { return { self.open(step) } }
        switch key {
        case "done": return { self.sheet = .finish }
        case "extra", "extra_note": return { self.openExtra(prices: key == "extra") }
        case "start": return { Task { await self.run(key, CrewDayCrewEndpoints.start(home: self.homeId)) } }
        case "withdraw_extra": return { Task { await self.run(key, CrewDayCrewEndpoints.withdrawExtra(home: self.homeId)) } }
        case "ask_address":
            return {
                Task { await self.run(key, CrewDayCrewEndpoints.ask(home: self.homeId, kind: "address"), done: "Asked. They decide.") }
            }
        case "stop_report": return { self.open(.stopReport) }
        default:
            // "stop" is the red button's, which asks why first.
            guard let tap = CrewDayTap(key) else { return nil }
            return { Task { await self.run(key, tap.endpoint(home: self.homeId), done: tap.said) } }
        }
    }

    /// Tells a home when to expect the crew: from then, for half an hour.
    static func onTheWay(home id: String, minutes: Int) -> Endpoint {
        let from = Date().addingTimeInterval(TimeInterval(minutes * 60))
        return CrewDayCrewEndpoints.onTheWay(home: id, from: from, to: from.addingTimeInterval(30 * 60))
    }
}

extension CrewDayHomeDTO {
    /// The server offers this step here now.
    func offers(_ step: String) -> Bool {
        actions.contains { $0.key == step }
    }
}

/// A step that a tap does, with nothing to write, and what is said after it.
enum CrewDayTap: String {
    case here, skip, accessRestored = "access_restored", resume

    init?(_ key: String) {
        self.init(rawValue: key)
    }

    var said: String {
        switch self {
        case .here: "They know you're here."
        case .skip: "Skipped for now. It's last on today's route."
        case .accessRestored: "You can go back in."
        case .resume: "Work goes on."
        }
    }

    func endpoint(home id: String) -> Endpoint {
        switch self {
        case .here: CrewDayStopEndpoints.here(home: id)
        case .skip: CrewDayStopEndpoints.skip(home: id)
        case .accessRestored: CrewDayStopEndpoints.accessRestored(home: id)
        case .resume: CrewDayStopEndpoints.resume(home: id)
        }
    }
}
