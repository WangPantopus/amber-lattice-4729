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
    }

    /// Its stop goes from the kept route; what the worker wrote themself stays.
    func leaves(_ homeId: String) {
        keepRoutes(routes.map { $0.account == account ? $0.without(homeId) : $0 })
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

    /// Not one of a day that is still running here: also a report that waited for days.
    func isLate(_ homeId: String) -> Bool {
        !routes.contains { $0.account == account && $0.stops.contains { $0.homeId == homeId && !$0.isLate } }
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
}
