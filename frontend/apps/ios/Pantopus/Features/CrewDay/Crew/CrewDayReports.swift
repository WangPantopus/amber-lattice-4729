//
//  CrewDayReports.swift
//  Pantopus
//
//  The report of a finished stop, kept on this phone until the server has it. A worker often stands where there is no
//  signal: the photos and the note are written down first and sent from there, once, when there is a connection, when the
//  app is opened again, or on the worker's tap. Until the server answers, nobody was told and the household's time to look
//  hasn't started; every screen says so. It lies in files no backup holds, under the account that made it, and goes when it
//  was sent, when the worker removes it, on signing out, when the session was ended for safety, and when someone else signs in
//  here. A session that only ran out leaves it for the same person.
//

import Foundation
import Observation
import UIKit

@Observable
@MainActor
final class CrewDayReports {
    static let shared = CrewDayReports()

    /// Everybody's on this phone.
    private var all: [CrewDayReport]
    /// Today's stops, for a report where the route itself can't be read.
    private var routes: [CrewDayKeptRoute]
    /// The one on its way now.
    private(set) var sending: String?
    /// Sent since the app was opened: the page of the stop says so, and closes.
    private(set) var sent: Set<String> = []
    /// A stop that was reported before this one arrived: the first report is what the household sees.
    private(set) var reportedBefore: Set<String> = []

    /// Work that was stopped here and that the server doesn't have yet. It goes before a report of the same home.
    let stops = CrewDayStops()

    /// The manager's number of a day, by its reader and day, as it was last read: a stop can outlive its kept route.
    private var managers: [String: CrewDayPhoneDTO] = [:]

    /// Stops whose address the server opens no more, with what they are called instead. A form that is open still has the old one.
    @ObservationIgnored private var closed: [String: String] = [:]
    /// Made before the phone's first unlock, for a call: nothing could be read yet.
    @ObservationIgnored private var isLocked: Bool
    /// The stops whose form is open now, with their day.
    @ObservationIgnored private var changing: [String: String] = [:]
    /// The report read in its sheet: its place on the page stays while it goes, so the sheet can say that it went.
    var reading: String?
    @ObservationIgnored private let background = CrewDayBackgroundTime("Crew Day report")
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var again: Task<Void, Never>?
    @ObservationIgnored private var opening: (any NSObjectProtocol)?
    private static let month: TimeInterval = 30 * 24 * 60 * 60

    init() {
        isLocked = CrewDayReportFiles.isLocked
        all = CrewDayReportFiles.all(since: Date(timeIntervalSinceNow: -Self.month))
        routes = CrewDayReportFiles.routes()
        opening = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.sendWaiting() }
        }
        stops.onArrived = { [weak self] in self?.sendReports() }
        watch()
        settle()
    }

    /// Reads what was closed at the start, once it opens, so nothing new is written over it.
    private func readWhatWasLocked() {
        guard isLocked, !CrewDayReportFiles.isLocked else { return }
        isLocked = false
        let kept = CrewDayReportFiles.all(since: Date(timeIntervalSinceNow: -Self.month))
        all += kept.filter { one in !all.contains { $0.homeId == one.homeId && $0.account == one.account } }
        stops.readAgain()
        routes += CrewDayReportFiles.routes().filter { one in !routes.contains { $0.dayId == one.dayId && $0.date == one.date } }
    }

    private var account: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// The signed-in worker's, oldest first.
    var mine: [CrewDayReport] {
        guard let account else { return [] }
        return all.filter { $0.account == account }.sorted { $0.changedAt < $1.changedAt }
    }

    func report(of homeId: String) -> CrewDayReport? {
        mine.first { $0.homeId == homeId }
    }

    // MARK: Writing it down

    /// Keeps the report as it stands. False where the phone couldn't (no room left).
    @discardableResult
    func keep(_ report: CrewDayReport) -> Bool {
        var report = report
        report.changedAt = Date()
        return replace(report)
    }

    @discardableResult
    private func replace(_ report: CrewDayReport) -> Bool {
        guard mayKeep(for: report.account) else { return false }
        var report = report
        if let place = closed[report.homeId], !report.place.hasSuffix(place) { report.place = place }
        all.removeAll { $0.homeId == report.homeId && $0.account == report.account }
        all.append(report)
        return CrewDayReportFiles.write(report)
    }

    /// A form can still be open, in another window too, when its worker signs out: nothing is written down again after that.
    private func mayKeep(for owner: String) -> Bool {
        account.map { $0 == owner } ?? !leavesNothing
    }

    /// The stop's report, or a new one for it; nil while nobody is signed in.
    func started(homeId: String, dayId: String, place: String) -> CrewDayReport? {
        readWhatWasLocked()
        guard let account else { return nil }
        if var kept = report(of: homeId) {
            kept.place = place
            return kept
        }
        return CrewDayReport(homeId: homeId, account: account, dayId: dayId, place: place)
    }

    func photo(_ photo: CrewDayReport.Photo, of report: CrewDayReport) -> UIImage? {
        UIImage(contentsOfFile: CrewDayReportFiles.photo(photo.id, of: report).path)
    }

    /// Writes one picture down; its name here, or nil where the phone couldn't.
    func add(_ jpeg: Data, to report: CrewDayReport) -> CrewDayReport.Photo? {
        guard mayKeep(for: report.account) else { return nil }
        let photo = CrewDayReport.Photo(id: UUID().uuidString.lowercased(), addedAt: Date())
        return CrewDayReportFiles.write(jpeg, as: photo.id, of: report) ? photo : nil
    }

    func forget(_ photo: String, of report: CrewDayReport) {
        CrewDayReportFiles.removePhoto(photo, of: report)
    }

    func remove(_ report: CrewDayReport) {
        all.removeAll { $0.homeId == report.homeId && $0.account == report.account }
        CrewDayReportFiles.remove(report)
        CrewDayReportReminder.set(for: mine)
    }

    /// Stop was pressed: written down, on the page and on its way at once. False while nobody is signed in: nothing was kept.
    func stop(_ place: CrewDayStopPlace, reason: CrewDayStopReason, note: String) -> Bool {
        readWhatWasLocked()
        guard let account else { return false }
        stops.keep(.init(
            homeId: place.homeId,
            account: account,
            dayId: place.dayId,
            label: place.label,
            reason: reason,
            note: note,
            pressedAt: Date(),
            manager: manager(of: place.dayId)
        ))
        stops.sendWaiting(now: true)
        return true
    }

    /// Somebody was hurt, and the server isn't known to have heard of it, or refused it. Worth a word before a chosen sign-out
    /// deletes it: "Pantopus hasn't heard yet that someone was hurt." Asks nobody but this phone.
    func holdsUnsentHurt() -> Bool {
        readWhatWasLocked()
        return stops.mine.contains { $0.reason == .hurt }
    }

    // MARK: Sending it

    /// The worker finished it: it goes now, or as soon as it can.
    func finish(_ report: CrewDayReport) -> Bool {
        var report = report
        // Changed after it was finished, it was still finished then.
        if report.finishedAt == nil { report.finishedAt = Date() }
        report.stage = .waiting
        report.said = nil
        sent.remove(report.homeId)
        reportedBefore.remove(report.homeId)
        guard keep(report) else { return false }
        CrewDayReportReminder.set(for: mine)
        tries = 0
        sendWaiting()
        return true
    }

    /// Another try at one the server refused, or that waits.
    func sendAgain(_ report: CrewDayReport) {
        _ = finish(report)
    }

    /// Everything that waits: stops first, each home's before its report.
    func sendWaiting() {
        readWhatWasLocked()
        stops.sendWaiting()
        sendReports()
    }

    /// One after another. A second call while one is out does nothing: a report goes once. One that doesn't get through
    /// keeps none of the others back.
    private func sendReports() {
        guard sending == nil, NetworkMonitor.shared.isOnline, nextToSend([]) != nil else { return }
        again?.cancel()
        background.begin()
        // Taken now, not when the task begins, so nothing opens it to change it in between.
        sending = nextToSend([])?.homeId
        Task {
            var failed: Set<String> = []
            while let next = nextToSend(failed) {
                sending = next.homeId
                if await send(next) { tries = 0 } else { failed.insert(next.homeId) }
            }
            sending = nil
            background.end()
            if !failed.isEmpty { tryLater() }
        }
    }

    private func nextToSend(_ failed: Set<String>) -> CrewDayReport? {
        mine.first {
            $0.stage == .waiting && changing[$0.homeId] == nil && !failed.contains($0.homeId) && !stops.waits($0.homeId)
        }
    }

    /// Its form is open: nothing of it goes while its worker changes it.
    func startChanging(_ homeId: String, dayId: String) {
        changing[homeId] = dayId
    }

    func stopChanging(_ homeId: String) {
        changing[homeId] = nil
        CrewDayReportReminder.set(for: mine)
        sendWaiting()
    }

    /// True once it needn't be tried by itself any more: the server has it, or said no.
    private func send(_ given: CrewDayReport) async -> Bool {
        var report = given
        do {
            for photo in given.photos where photo.path == nil {
                guard let jpeg = try? Data(contentsOf: CrewDayReportFiles.photo(photo.id, of: report)) else {
                    return stop(&report, .needsYou, "One photo can't be read any more. Take it out and send the report again.")
                }
                let path = try await MultipartUploader.shared.uploadCrewDayPhoto(jpeg, to: .work(homeId: report.homeId))
                // Only this photo's place on the server is new; the rest is as its worker left it meanwhile.
                guard var now = stillWaiting(report) else { return true }
                if let at = now.photos.firstIndex(where: { $0.id == photo.id }) { now.photos[at].path = path }
                keep(now)
                report = now
            }
            guard stillWaiting(report) != nil else { return true }
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.done(
                home: report.homeId,
                photoPaths: report.photos.compactMap(\.path),
                summary: report.summary,
                capturedAt: report.takenAt
            ))
            // The server answers the same to a report sent twice; one made by somebody else stays as they wrote it.
            // An earlier one of this worker's stays too, when only its answer was lost.
            let theirs = Set(answer.home.photos.map(\.path)), ours = Set(report.photos.compactMap(\.path))
            if answer.home.summary.map({ $0 != report.summary }) ?? false || (!theirs.isEmpty && theirs != ours) {
                reportedBefore.insert(report.homeId)
            }
            sent.insert(report.homeId)
            remove(report)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            guard stillWaiting(report) != nil else { return true }
            return refused(&report, error)
        }
    }

    /// The report as it is now, while it is still to go: not taken back, not being changed, its worker still signed in, and
    /// no stop pressed since that has to go first.
    private func stillWaiting(_ report: CrewDayReport) -> CrewDayReport? {
        guard changing[report.homeId] == nil, !stops.waits(report.homeId), let now = self.report(of: report.homeId),
              now.stage == .waiting else { return nil }
        return now
    }

    private func refused(_ report: inout CrewDayReport, _ error: any Error) -> Bool {
        switch error as? APIError {
        case .forbidden, .notFound:
            return stop(&report, .offRoute, nil)
        case let .clientError(status, _) where ![408, 429].contains(status):
            // The home picked another date, or closed: its address closed with it.
            if CrewDayErrors.code(error) == "NOT_ON_ROUTE", closed[report.homeId] == nil, !report.place.hasPrefix("Stop ") {
                closed[report.homeId] = CrewDayReport.namelessPlace
            }
            return stop(&report, .needsYou, CrewDayErrors.message(error))
        default:
            // No signal, a busy server, a session being renewed: it stays, and is tried again.
            return false
        }
    }

    private func stop(_ report: inout CrewDayReport, _ stage: CrewDayReport.Stage, _ said: String?) -> Bool {
        report.stage = stage
        report.said = said
        // The address closed with the route: it doesn't stay on this phone.
        if stage == .offRoute { report.place = CrewDayReport.closedPlace }
        keep(report)
        CrewDayReportReminder.set(for: mine)
        return true
    }

    /// With a connection that didn't carry it: after half a minute, then a little later each time.
    private func tryLater() {
        tries += 1
        let wait = min(30 * tries, 300)
        again?.cancel()
        again = Task {
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled else { return }
            sendWaiting()
        }
    }

    // MARK: The connection and the account

    /// A connection that comes back sends what waits; another account, or signing out, takes away what was the last one's.
    private func watch() {
        withObservationTracking {
            _ = NetworkMonitor.shared.isOnline
            _ = AuthManager.shared.state
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.watch()
                self?.settle()
            }
        }
    }

    private func settle() {
        switch AuthManager.shared.state {
        case let .signedIn(user): stay { $0 == user.id }
        case .signedOut: if leavesNothing { stay { _ in false } }
        case .unknown, .resumable: break
        }
        sendWaiting()
    }

    /// Only a session that ran out keeps the work, for the same person. Signing out, deleting the account and every end for
    /// safety's sake take it with them: somebody else may hold this device.
    private var leavesNothing: Bool {
        if AuthManager.shared.didSignOutDeliberately { return true }
        switch AuthManager.shared.sessionEndReason {
        case .tokenReuse, .deviceMismatch, .deviceRevoked, .sessionRevoked, .accountDeletionUnconfirmed: return true
        case .sessionExpiredInactive, .expired, .dpopRequired, .dpopInvalid, .dpopReplay, .resumeGrantInvalid, nil: return false
        }
    }

    /// Whose reports stay on this device. The app asks this of everything saved as it starts, signs in and signs out.
    func keepOnly(accounts stays: (String) -> Bool) {
        stay(stays)
        sendWaiting()
    }

    private func stay(_ stays: (String) -> Bool) {
        CrewDayUnsure.keepOnly(stays)
        readWhatWasLocked()
        stops.keepOnly(stays)
        keepRoutes(routes.filter { stays($0.account) })
        let gone = all.filter { !stays($0.account) }
        guard !gone.isEmpty else { return }
        gone.forEach(CrewDayReportFiles.remove)
        all.removeAll { !stays($0.account) }
        CrewDayReportReminder.set(for: mine)
    }
}

// MARK: - Today's stops

extension CrewDayReports {
    /// A home's own page says it too. None there means none any more: the owner took it off, or the route is somebody else's.
    func heard(manager phone: CrewDayPhoneDTO?, dayId: String) {
        guard let account else { return }
        managers["\(account) \(dayId)"] = phone
        guard phone == nil, routes.contains(where: { $0.account == account && $0.dayId == dayId && $0.manager != nil }) else { return }
        for at in routes.indices where routes[at].account == account && routes[at].dayId == dayId {
            routes[at].manager = nil
        }
        CrewDayReportFiles.write(routes)
    }

    /// Whom the signed-in worker calls about this day; without a day, only where today's routes all name the same number.
    func manager(of dayId: String?) -> CrewDayPhoneDTO? {
        guard let account else { return nil }
        let mine = routes.filter { $0.account == account }
        guard let dayId else {
            let numbers = Set(mine.map(\.manager))
            return numbers.count == 1 ? numbers.first.flatMap(\.self) : nil
        }
        return managers["\(account) \(dayId)"] ?? mine.first { $0.dayId == dayId }?.manager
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

    /// The signed-in worker's stops of today that still need a report.
    var workToday: [CrewDayWork] {
        guard let account else { return [] }
        let stops = routes.filter { $0.account == account }.flatMap { route in route.stops.filter { $0.canReport(on: route.date) } }
        // One that is only started still has to be finished.
        return stops.filter { stop in
            let stage = report(of: stop.homeId)?.stage
            return (stage == nil || stage == .draft) && !isBehind(stop.homeId)
        }
    }

    /// What was just read of a day, for later without signal. A day that isn't today's, or isn't theirs any more, leaves none.
    func keepRoute(of day: CrewDayDetailDTO) {
        guard let account else { return }
        // An owner or editor who isn't named on the route still reads what the server opens to them.
        if day.onRoute == false, !day.canEdit {
            closeAddresses(ofDay: day.id)
        } else {
            let homes = day.groups.flatMap(\.homes) + day.routes.flatMap { $0.stops + $0.offRoute }
            follow(homes)
            closeAddresses(ofDay: day.id, except: Set(homes.map(\.id)), as: CrewDayReport.namelessPlace)
        }
        stops.wasRead(dayId: day.id)
        managers["\(account) \(day.id)"] = day.managerPhone
        keepRoutes(routes.filter { $0.dayId != day.id } + CrewDayKeptRoute.all(of: day, account: account))
    }

    /// The server doesn't open this day to them any more.
    func forgetRoute(of dayId: String) {
        closeAddresses(ofDay: dayId)
        if let account { managers["\(account) \(dayId)"] = nil }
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

    private func keepRoutes(_ next: [CrewDayKeptRoute]) {
        let next = next.filter { !$0.isOver }.sorted { ($0.dayId, $0.date) < ($1.dayId, $1.date) }
        guard next != routes else { return }
        routes = next
        CrewDayReportFiles.write(next)
    }
}
