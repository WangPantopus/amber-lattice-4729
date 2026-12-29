//
//  CrewDayReports.swift
//  Pantopus
//
//  The report of a finished stop, kept on this phone until the server has it. A worker often stands where there is no
//  signal: the photos and the note are written down first and sent from there, once, when there is a connection, when the
//  app is opened again, or on the worker's tap. Until the server answers, nobody was told and the household's time to look
//  hasn't started; every screen says so. It lies in files no backup holds, under the account that made it, and goes when it
//  was sent, when the worker removes it, on signing out, and when someone else signs in here.
//

import Foundation
import Observation
import UIKit

/// One stop's report as its worker made it.
struct CrewDayReport: Codable, Equatable, Identifiable {
    struct Photo: Codable, Equatable, Identifiable {
        /// The name of its file here.
        let id: String
        /// Where the server keeps it, once it went up.
        var path: String?
        let addedAt: Date
        /// When it was taken; nil where that isn't known, and then nobody is told a time.
        var takenAt: Date?
    }

    enum Stage: String, Codable {
        /// Still being filled in.
        case draft
        /// Finished: it goes as soon as it can.
        case waiting
        /// The server read it and said no; its words are in `said`.
        case needsYou
        /// The worker isn't on this route any more: nothing is sent, and the address is gone from here.
        case offRoute
    }

    let homeId: String
    let account: String
    let dayId: String
    /// The stop as the worker knows it, its address while that is open to them.
    var place: String
    var photos: [Photo] = []
    /// What was ticked of the work that was agreed.
    var done: [String] = []
    var note = ""
    var stage = Stage.draft
    var said: String?
    /// When the worker finished it, by this device's clock: only to say so here. The server's clock starts everything else.
    var finishedAt: Date?
    var changedAt = Date()

    /// When the last picture was taken, only where every one of them says so.
    var takenAt: Date? {
        photos.allSatisfy { $0.takenAt != nil } ? photos.compactMap(\.takenAt).max() : nil
    }

    static let closedPlace = "A stop on your old route"

    var id: String {
        homeId
    }

    /// The words the household reads: what was done, then the worker's own. The server takes 500 letters, and the
    /// worker's own come first where both don't fit.
    var summary: String {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !done.isEmpty else { return String(words.prefix(500)) }
        let both = "Done: \(done.joined(separator: ". ")).\(words.isEmpty ? "" : " \(words)")"
        return both.count <= 500 || words.isEmpty ? String(both.prefix(500)) : String(words.prefix(500))
    }
}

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
    /// A stop somebody else on the team had already reported: theirs is what the household sees.
    private(set) var reportedByOthers: Set<String> = []

    /// Whose form is open now.
    @ObservationIgnored private var changing: Set<String> = []
    /// The report read in its sheet: its place on the page stays while it goes, so the sheet can say that it went.
    var reading: String?
    @ObservationIgnored private var hold = UIBackgroundTaskIdentifier.invalid
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var again: Task<Void, Never>?
    @ObservationIgnored private var opening: (any NSObjectProtocol)?
    private static let month: TimeInterval = 30 * 24 * 60 * 60

    init() {
        all = CrewDayReportFiles.all(since: Date(timeIntervalSinceNow: -Self.month))
        routes = CrewDayReportFiles.routes()
        opening = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.sendWaiting() }
        }
        watch()
        settle()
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
        all.removeAll { $0.homeId == report.homeId && $0.account == report.account }
        all.append(report)
        return CrewDayReportFiles.write(report)
    }

    /// The stop's report, or a new one for it; nil while nobody is signed in.
    func started(homeId: String, dayId: String, place: String) -> CrewDayReport? {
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

    // MARK: Sending it

    /// The worker finished it: it goes now, or as soon as it can.
    func finish(_ report: CrewDayReport) -> Bool {
        var report = report
        // Changed after it was finished, it was still finished then.
        if report.finishedAt == nil { report.finishedAt = Date() }
        report.stage = .waiting
        report.said = nil
        sent.remove(report.homeId)
        reportedByOthers.remove(report.homeId)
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

    /// Sends what waits, one after another. A second call while one is out does nothing: a report goes once. One that
    /// doesn't get through keeps none of the others back.
    func sendWaiting() {
        guard sending == nil, NetworkMonitor.shared.isOnline, nextToSend([]) != nil else { return }
        again?.cancel()
        holdBackground()
        // Taken now, not when the task begins, so nothing opens it to change it in between.
        sending = nextToSend([])?.homeId
        Task {
            var failed: Set<String> = []
            while let next = nextToSend(failed) {
                sending = next.homeId
                if await send(next) { tries = 0 } else { failed.insert(next.homeId) }
            }
            sending = nil
            releaseBackground()
            if !failed.isEmpty { tryLater() }
        }
    }

    private func nextToSend(_ failed: Set<String>) -> CrewDayReport? {
        mine.first { $0.stage == .waiting && !changing.contains($0.homeId) && !failed.contains($0.homeId) }
    }

    /// A little time to finish when the app is left; the system ends an app that keeps it too long.
    private func holdBackground() {
        releaseBackground()
        hold = UIApplication.shared.beginBackgroundTask(withName: "Crew Day report") { [weak self] in
            Task { @MainActor in self?.releaseBackground() }
        }
    }

    private func releaseBackground() {
        guard hold != .invalid else { return }
        UIApplication.shared.endBackgroundTask(hold)
        hold = .invalid
    }

    /// Its form is open: nothing of it goes while its worker changes it.
    func startChanging(_ homeId: String) {
        changing.insert(homeId)
    }

    func stopChanging(_ homeId: String) {
        changing.remove(homeId)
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
            if let said = answer.home.summary, said != report.summary { reportedByOthers.insert(report.homeId) }
            sent.insert(report.homeId)
            remove(report)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            guard stillWaiting(report) != nil else { return true }
            return refused(&report, error)
        }
    }

    /// The report as it is now, while it is still to go: not taken back, not being changed, its worker still signed in.
    private func stillWaiting(_ report: CrewDayReport) -> CrewDayReport? {
        guard !changing.contains(report.homeId), let now = self.report(of: report.homeId), now.stage == .waiting else { return nil }
        return now
    }

    private func refused(_ report: inout CrewDayReport, _ error: any Error) -> Bool {
        switch error as? APIError {
        case .forbidden, .notFound:
            stop(&report, .offRoute, nil)
        case let .clientError(status, _) where ![408, 429].contains(status):
            stop(&report, .needsYou, CrewDayErrors.message(error))
        default:
            // No signal, a busy server, a session being renewed: it stays, and is tried again.
            false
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
        case .signedOut: if AuthManager.shared.didSignOutDeliberately { stay { _ in false } }
        // A session that ran out keeps the work for the same person.
        case .unknown, .resumable: break
        }
        sendWaiting()
    }

    /// Whose reports stay on this device. The app asks this of everything saved as it starts, signs in and signs out.
    func keepOnly(accounts stays: (String) -> Bool) {
        stay(stays)
        sendWaiting()
    }

    private func stay(_ stays: (String) -> Bool) {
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
    /// The signed-in worker's stops of today that still need a report.
    var workToday: [CrewDayWork] {
        guard let account else { return [] }
        let dates = CrewDayKeptRoute.dates
        let stops = routes.filter { $0.account == account && dates.contains($0.date) }.flatMap(\.stops)
        // One that is only started still has to be finished.
        return stops.filter { stop in
            let stage = report(of: stop.homeId)?.stage
            return (stage == nil || stage == .draft) && !sent.contains(stop.homeId)
        }
    }

    /// What was just read of a day, for later without signal. A day that isn't today's, or isn't theirs any more, leaves none.
    func keepRoute(of day: CrewDayDetailDTO) {
        guard let account else { return }
        if day.onRoute == false { closeAddresses { $0.dayId == day.id } }
        keepRoutes(routes.filter { $0.dayId != day.id } + [CrewDayKeptRoute(day, account: account)].compactMap { $0 })
    }

    /// The server doesn't open this day to them any more.
    func forgetRoute(of dayId: String) {
        closeAddresses { $0.dayId == dayId }
        keepRoutes(routes.filter { $0.dayId != dayId })
    }

    /// The route went to somebody else: what is kept here loses its address, whether it was ever sent or not.
    func closeAddresses(where isClosed: (CrewDayReport) -> Bool) {
        for var report in mine where isClosed(report) && report.place != CrewDayReport.closedPlace {
            report.place = CrewDayReport.closedPlace
            replace(report)
        }
    }

    private func keepRoutes(_ next: [CrewDayKeptRoute]) {
        let dates = CrewDayKeptRoute.dates
        let next = next.filter { dates.contains($0.date) }.sorted { $0.dayId < $1.dayId }
        guard next != routes else { return }
        routes = next
        CrewDayReportFiles.write(next)
    }
}
