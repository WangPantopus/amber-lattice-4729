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
        case quote, decline, release, extra, newTime = "new_time", onTheWay = "on_the_way", cantGetIn = "cant_get_in"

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

        var id: Self {
            self
        }
    }

    let homeId: String
    private(set) var phase = CrewDayPhase<CrewDayHomePageDTO>.loading
    private(set) var busy: String?
    var problem: String?
    var toast: ToastMessage?
    var sheet: Sheet?
    /// What the page was opened for comes up by itself, once.
    private var opening: CrewDayHomeOpening?

    init(homeId: String, opens: CrewDayHomeOpening?) {
        self.homeId = homeId
        opening = opens
    }

    var page: CrewDayHomePageDTO? {
        phase.value
    }

    func load() async {
        guard busy == nil else { return }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId))
            guard busy == nil else { return }
            let before = page?.home.state
            phase = .loaded(answer.home)
            // The household answered: the route beside this page reads again too.
            if let before, before != answer.home.home.state {
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            }
        } catch is CancellationError {
            return
        } catch {
            switch error as? APIError {
            case .forbidden, .notFound: CrewDayReports.shared.closeAddresses { [homeId] in $0.homeId == homeId }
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
        let steps: [CrewDayHomeOpening: String] = [.report: "done", .cantGetIn: "cant_get_in", .newTime: "new_time", .extra: "extra"]
        sheet = nil
        guard let key = steps[asked], page.home.actions.contains(where: { $0.key == key }) else { return }
        perform(key)?()
    }

    func open(_ next: Step) {
        problem = nil
        sheet = .step(next)
    }

    func close() {
        sheet = nil
    }

    func run(_ key: String, _ endpoint: Endpoint, done: String? = nil) async {
        guard busy == nil else { return }
        busy = key
        problem = nil
        defer { busy = nil }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(endpoint)
            phase = .loaded(answer.home)
            sheet = nil
            if let done { toast = ToastMessage(text: done, kind: .success) }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            problem = CrewDayErrors.message(error)
            if CrewDayErrors.code(error) == "CHANGED" {
                let now: CrewDayHomeAnswer? = try? await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId))
                if let now { phase = .loaded(now.home) }
            }
        }
    }

    /// Answers what went wrong, or nil.
    func send(_ text: String) async -> String? {
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.message(home: homeId, text: text))
            phase = .loaded(answer.home)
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
        case "start": return { Task { await self.run(key, CrewDayCrewEndpoints.start(home: self.homeId)) } }
        case "withdraw_extra": return { Task { await self.run(key, CrewDayCrewEndpoints.withdrawExtra(home: self.homeId)) } }
        default: return nil
        }
    }

    /// Tells a home when to expect the crew: from then, for half an hour.
    static func onTheWay(home id: String, minutes: Int) -> Endpoint {
        let from = Date().addingTimeInterval(TimeInterval(minutes * 60))
        return CrewDayCrewEndpoints.onTheWay(home: id, from: from, to: from.addingTimeInterval(30 * 60))
    }
}
