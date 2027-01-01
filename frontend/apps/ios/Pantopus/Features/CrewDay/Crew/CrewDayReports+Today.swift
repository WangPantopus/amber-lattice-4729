//
//  CrewDayReports+Today.swift
//  Pantopus
//
//  What a worker can still do at the homes kept on this phone, where no page can be read.
//

import Foundation

extension CrewDayReports {
    /// Whom the signed-in worker calls about this day; without a day, only where the days still going all name the same number.
    func manager(of dayId: String?) -> CrewDayPhoneDTO? {
        guard let account else { return nil }
        let mine = routes.filter { $0.account == account }
        guard let dayId else {
            // A day that has ended has lost its number, and says nothing about whom to call now.
            let numbers = Set(mine.filter { !$0.stops.allSatisfy { $0.isPast == true } }.map(\.manager))
            return numbers.count == 1 ? numbers.first.flatMap(\.self) : nil
        }
        return managers["\(account) \(dayId)"] ?? mine.first { $0.dayId == dayId }?.manager
    }

    /// An unsent stop shows its manager's number on its own card; one whose day has ended has none left to show. A day's
    /// page has only that day's cards, so only they count there, and their number is the one the page would offer.
    func waitingStopHasNumber(on dayId: String?) -> Bool {
        stops.mine.contains { $0.isWaiting && $0.dayId == dayId ?? $0.dayId && (manager(of: $0.dayId) ?? $0.manager) != nil }
    }

    /// The server says that this home isn't theirs any more, or that its visit went elsewhere: nothing of it stays among the kept.
    func lost(home homeId: String) {
        closeAddresses(ofHome: homeId)
        leaves(homeId)
        CrewDayAccessLoss.home(homeId).announce()
    }

    /// The server refused a stop as not theirs: also where no route of its day was kept here.
    func lost(_ stop: CrewDayKeptStop) {
        managers["\(stop.account) \(stop.dayId)"] = nil
        lost(home: stop.homeId)
    }

    /// Its stop goes from the kept route; what the worker wrote themself stays.
    func leaves(_ homeId: String) {
        losses += 1
        keepRoutes(routes.map { $0.account == account ? $0.without(homeId) : $0 })
        trim { $0.homeId == homeId }
        forgetNumbers(of: [homeId])
    }

    /// Access is gone: the manager's number of these goes at once, from a stop that waits and from what would write it into the
    /// next one. The stop itself, the worker's words and the reason stay.
    func forgetNumbers(of homes: Set<String> = [], days: Set<String> = []) {
        guard let account, !homes.isEmpty || !days.isEmpty else { return }
        for dayId in days {
            managers["\(account) \(dayId)"] = nil
        }
        stops.forgetManagers { $0.account == account && (homes.contains($0.homeId) || days.contains($0.dayId)) }
    }

    /// Reported, or stopped: nothing more is asked about it before its route is read again.
    private func isBehind(_ homeId: String) -> Bool {
        sent.contains(homeId) || stops.waits(homeId) || stops.taken[homeId] != nil
    }

    /// Today's homes that can be stopped where no page can be read, the ones where work has begun first. One whose finished
    /// report still waits here is among them: damage is often found last, and its stop goes before the report.
    func placesToStop(dayId: String? = nil) -> [CrewDayStopPlace] {
        guard let account else { return [] }
        let places = routes.filter { $0.account == account && $0.dayId == dayId ?? $0.dayId }.flatMap { route in
            route.stops.filter { !isBehind($0.homeId) }.compactMap { CrewDayStopPlace($0, on: route.date) }
        }
        return places.filter(\.isStarted) + places.filter { !$0.isStarted }
    }

    /// Its report goes only once there is a way in.
    func needsWayIn(_ homeId: String) -> Bool {
        routes.contains { $0.account == account && $0.stops.contains { $0.homeId == homeId && $0.needsWayIn } }
    }

    /// Not a home of a day that was opened here and is still running: also a report that waited for days.
    func asksFirst(_ homeId: String) -> Bool {
        !routes.contains { route in
            route.account == account && route.stops.contains { $0.homeId == homeId && !$0.isLate && $0.isComing != true }
        }
    }

    /// The signed-in worker's stops of today that still need a report, and yesterday's.
    var workToday: [CrewDayWork] {
        guard let account else { return [] }
        let stops = routes.filter { $0.account == account }
            .flatMap { route in route.stops.filter { $0.canReport(on: route.date) }.map { $0.kept(on: route.date) } }
        // One that is only started still has to be finished.
        return stops.filter { stop in
            let stage = report(of: stop.homeId)?.stage
            return (stage == nil || stage == .draft) && !isBehind(stop.homeId)
        }
    }

    /// Only a session that ran out keeps what the worker wrote, for the same person. Signing out, deleting the account and every end for
    /// safety's sake take it with them: somebody else may hold this device.
    var leavesNothing: Bool {
        if AuthManager.shared.didSignOutDeliberately { return true }
        switch AuthManager.shared.sessionEndReason {
        case .tokenReuse, .deviceMismatch, .deviceRevoked, .sessionRevoked, .accountDeletionUnconfirmed: return true
        case .sessionExpiredInactive, .expired, .dpopRequired, .dpopInvalid, .dpopReplay, .resumeGrantInvalid, nil: return false
        }
    }

    /// Somebody was hurt, and the server isn't known to have heard of it, or refused it. Worth a word before a chosen sign-out
    /// deletes it: "Pantopus hasn't heard yet that someone was hurt." Asks nobody but this phone.
    func holdsUnsentHurt() -> Bool {
        readWhatWasLocked()
        return stops.mine.contains { $0.reason == .hurt }
    }

    /// Keep the worker's words, ticks and photos. A failed write leaves the refusal in place for another acknowledgment.
    func keepDraft(after stop: CrewDayKeptStop) -> Bool {
        readWhatWasLocked()
        guard !stop.isWaiting, stops.stop(of: stop.homeId) == stop, !CrewDayReportFiles.isLocked else { return false }
        guard var report = report(of: stop.homeId) else {
            return !CrewDayReportFiles.hasReport(account: stop.account, home: stop.homeId)
        }
        guard report.account == stop.account, report.dayId == stop.dayId else { return false }
        if report.stage == .waiting {
            report.stage = .draft
            report.finishedAt = nil
            report.said = nil
        }
        guard replace(report, requireWrite: true) else { return false }
        CrewDayReportReminder.set(for: mine)
        return true
    }

    /// Another try at one the server refused, or that waits.
    func sendAgain(_ report: CrewDayReport) {
        guard [.waiting, .needsYou].contains(report.stage), self.report(of: report.homeId) == report else { return }
        _ = finish(report)
    }
}
