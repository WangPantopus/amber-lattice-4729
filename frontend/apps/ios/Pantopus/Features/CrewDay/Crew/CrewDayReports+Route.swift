//
//  CrewDayReports+Route.swift
//  Pantopus
//
//  What was read of a day and its homes, and what follows from it for what is kept on this phone.
//

import Foundation

/// Taken before a read goes out. What comes back after another sign-in, the same person's too, or after the server took
/// something away, is neither shown nor kept.
struct CrewDayAsked: Hashable {
    let account: String?
    let session: Int
    let losses: Int
}

/// An open report and its route can be side by side. A refusal closes both before either asks again.
enum CrewDayAccessLoss {
    case home(String)
    case day(String)
    case route(String)

    static let notification = Notification.Name("pantopus.crewDayAccessLost")

    @MainActor func announce() {
        NotificationCenter.default.post(name: Self.notification, object: self)
    }
}

extension CrewDayDetailDTO {
    /// An editor can work with a home even if the route is assigned to someone else.
    var hasRouteAccess: Bool {
        canEdit || onRoute != false
    }
}

extension CrewDayReports {
    /// A delayed reply or tap from before a loss cannot become valid when the same reader gets the route back.
    func mayWork(on day: String, since reader: CrewDayAsked? = nil) -> Bool {
        let now = asked
        guard let account = now.account else { return false }
        if let reader, reader.account != account || reader.session != now.session { return false }
        guard let loss = routeLosses[day], loss.who.account == account, loss.who.session == now.session else { return true }
        return !loss.closed && (reader?.losses ?? now.losses) >= loss.who.losses
    }

    private func closeRoute(_ id: String) {
        losses += 1
        routeLosses[id] = (asked, true)
        closeAddresses(ofDay: id)
        forgetNumbers(days: [id])
        keepRoutes(routes.filter { $0.dayId != id })
    }

    var asked: CrewDayAsked {
        CrewDayAsked(account: account, session: AuthManager.shared.requestSessionGeneration, losses: losses)
    }

    // The client may wait before anything leaves, for a fresh sign-in above all. A yes may be overtaken meanwhile, or Stop
    // pressed for that home. So both are asked once more as the last thing before a report's photo or words go. Then nothing is
    // sent: the stop goes first, and the next try asks anew.

    /// One photo of a report, while the yes to it holds.
    func sendPhoto(_ jpeg: Data, home: String, while yes: CrewDayAsked) async throws -> String {
        try await MultipartUploader.shared.uploadCrewDayPhoto(jpeg, to: .work(homeId: home), dispatchGuard: holds(yes, home: home))
    }

    /// The report itself, while the yes to it holds.
    func sendDone(_ report: CrewDayReport, while yes: CrewDayAsked) async throws -> CrewDayHomeAnswer {
        try await APIClient.shared.request(CrewDayCrewEndpoints.done(
            home: report.homeId,
            photoPaths: report.photos.compactMap(\.path),
            summary: report.summary,
            capturedAt: report.takenAt,
            dispatchGuard: holds(yes, home: report.homeId)
        ))
    }

    private func holds(_ yes: CrewDayAsked, home: String) -> @MainActor @Sendable () throws -> Void {
        let review = stops.review(of: home)
        return { [weak self] in
            guard let self, asked == yes, !stops.waits(home), stops.review(of: home) == review,
                  report(of: home)?.stage == .waiting, changing[home] == nil else { throw CancellationError() }
        }
    }

    /// A page's read. An answer that was overtaken is thrown away and asked for again; after three it waits for the next one.
    func current<T: Sendable>(_ read: @MainActor () async throws -> T) async throws -> T {
        for _ in 0..<3 {
            let asked = asked
            let answer = try await read()
            if asked == self.asked { return answer }
        }
        throw CancellationError()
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
        if !day.hasRouteAccess {
            closeRoute(day.id)
            CrewDayAccessLoss.route(day.id).announce()
            return
        }
        routeLosses[day.id]?.closed = false
        let homes = day.groups.flatMap(\.homes) + day.routes.flatMap { $0.stops + $0.offRoute }
        follow(homes)
        closeAddresses(ofDay: day.id, except: Set(homes.map(\.id)), as: CrewDayReport.namelessPlace)
        stops.wasRead(dayId: day.id)
        heard(manager: day.managerPhone, dayId: day.id)
        keepRoutes(routes.filter { $0.dayId != day.id } + CrewDayKeptRoute.all(of: day, businessId: businessId, account: account))
    }

    /// The server doesn't open this day to them any more.
    func forgetRoute(of dayId: String) {
        closeRoute(dayId)
        CrewDayAccessLoss.day(dayId).announce()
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
            // Newly closed: a loss, so an older answer can't bring the address back.
            if closed[home.id] == nil { losses += 1 }
            closed[home.id] = home.label
            if let report = report(of: home.id), !report.place.hasSuffix(home.label) { replace(report) }
        }
        keepRoutes(routes.map { $0.account == account ? $0.after(homes) : $0 })
    }
}
