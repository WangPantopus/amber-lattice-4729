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
        case quote, decline, release, extra, newTime = "new_time", onTheWay = "on_the_way", cantGetIn = "cant_get_in", done

        var id: String {
            rawValue
        }
    }

    let homeId: String
    private(set) var phase = CrewDayPhase<CrewDayHomePageDTO>.loading
    private(set) var busy: String?
    var problem: String?
    var toast: ToastMessage?
    var step: Step?
    /// The work was reported just now: the page has done its part.
    private(set) var reported = false
    /// "Report done" opens by itself once, where the route's next stop asked for it.
    private var opensReport: Bool

    init(homeId: String, reports: Bool) {
        self.homeId = homeId
        opensReport = reports
    }

    var page: CrewDayHomePageDTO? {
        phase.value
    }

    func load() async {
        guard busy == nil else { return }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId))
            if busy == nil { phase = .loaded(answer.home) }
        } catch is CancellationError {
            return
        } catch {
            if CrewDayErrors.isGone(error) { phase = .gone } else if page == nil { phase = .failed(CrewDayErrors.message(error)) }
        }
        if opensReport, let page {
            opensReport = false
            if page.home.actions.contains(where: { $0.key == Step.done.rawValue }) { open(.done) }
        }
    }

    func open(_ next: Step) {
        problem = nil
        step = next
    }

    func close() {
        step = nil
    }

    func run(_ key: String, _ endpoint: Endpoint, done: String? = nil) async {
        guard busy == nil else { return }
        busy = key
        problem = nil
        defer { busy = nil }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(endpoint)
            phase = .loaded(answer.home)
            step = nil
            if let done { toast = ToastMessage(text: done, kind: .success) }
            if key == Step.done.rawValue { reported = true }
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
