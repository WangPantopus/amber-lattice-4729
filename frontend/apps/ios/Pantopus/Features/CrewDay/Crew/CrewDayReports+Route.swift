//
//  CrewDayReports+Route.swift
//  Pantopus
//
//  What was read of a day and its homes, and what follows from it for what is kept on this phone.
//

import Foundation

/// Taken before a read goes out. What comes back after another sign-in, or after the server took something away, is kept nowhere.
struct CrewDayAsked: Equatable {
    let account: String?
    let losses: Int
}

extension CrewDayReports {
    var asked: CrewDayAsked {
        CrewDayAsked(account: account, losses: losses)
    }

    /// What the crew's own words were copied from isn't this worker's any more; their photos, note and ticks stay.
    func trim(_ isMeant: (CrewDayReport) -> Bool) {
        for report in mine where report.isTrimmed != true && isMeant(report) {
            replace(report.trimmed())
        }
    }

    /// What was just read of a day, for later without signal. A day that isn't today's, or isn't theirs any more, leaves none.
    func keepRoute(of day: CrewDayDetailDTO, businessId: String) {
        guard let account else { return }
        // An owner or editor who isn't named on the route still reads what the server opens to them.
        if day.onRoute == false, !day.canEdit {
            losses += 1
            closeAddresses(ofDay: day.id)
            forgetNumbers(days: [day.id])
        } else {
            let homes = day.groups.flatMap(\.homes) + day.routes.flatMap { $0.stops + $0.offRoute }
            follow(homes)
            closeAddresses(ofDay: day.id, except: Set(homes.map(\.id)), as: CrewDayReport.namelessPlace)
        }
        stops.wasRead(dayId: day.id)
        managers["\(account) \(day.id)"] = day.managerPhone
        keepRoutes(routes.filter { $0.dayId != day.id } + CrewDayKeptRoute.all(of: day, businessId: businessId, account: account))
    }

    /// The server doesn't open this day to them any more.
    func forgetRoute(of dayId: String) {
        losses += 1
        closeAddresses(ofDay: dayId)
        forgetNumbers(days: [dayId])
        keepRoutes(routes.filter { $0.dayId != dayId })
    }

    /// The route, or one stop, isn't theirs any more: what is kept here loses its address, whether it was ever sent or not,
    /// and so does a form that is still open.
    func closeAddresses(
        ofDay day: String? = nil,
        ofHome home: String? = nil,
        except shown: Set<String> = [],
        as place: String = CrewDayReport.closedPlace
    ) {
        func isMeant(_ homeId: String, _ dayId: String) -> Bool {
            (day ?? dayId) == dayId && (home ?? homeId) == homeId && !shown.contains(homeId)
        }
        for (homeId, dayId) in changing where isMeant(homeId, dayId) {
            closed[homeId] = place
        }
        trim { isMeant($0.homeId, $0.dayId) }
        for report in mine where isMeant(report.homeId, report.dayId) && ![place, CrewDayReport.closedPlace].contains(report.place) {
            closed[report.homeId] = place
            replace(report)
        }
    }

    /// What was just read of these homes: one without an address has none here either, only its name on the day.
    func follow(_ homes: [CrewDayHomeDTO]) {
        let open = Set(homes.filter { $0.address != nil }.map(\.id))
        open.forEach { closed[$0] = nil }
        for home in homes where !open.contains(home.id) {
            closed[home.id] = home.label
            if let report = report(of: home.id), !report.place.hasSuffix(home.label) { replace(report) }
        }
        keepRoutes(routes.map { $0.account == account ? $0.after(homes) : $0 })
    }
}
