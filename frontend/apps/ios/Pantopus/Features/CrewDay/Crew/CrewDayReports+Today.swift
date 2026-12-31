//
//  CrewDayReports+Today.swift
//  Pantopus
//
//  What a worker can still do at the homes kept on this phone, where no page can be read.
//

import Foundation

extension CrewDayReports {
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

    /// Its day has ended, and what is written now is a late report.
    func isLate(_ homeId: String) -> Bool {
        routes.contains { $0.account == account && $0.stops.contains { $0.homeId == homeId && $0.isLate } }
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
