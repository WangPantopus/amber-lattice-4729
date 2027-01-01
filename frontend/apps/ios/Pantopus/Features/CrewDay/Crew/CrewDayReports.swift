//
//  CrewDayReports.swift
//  Pantopus
//
//  The report of a finished stop, kept on this phone until the server has it. A worker often stands where there is no
//  signal: the photos and the note are written down first and sent from there, once, when there is a connection, when the
//  app is opened again, or on the worker's tap. Until the server answers, nobody was told and the household's time to look
//  hasn't started; every screen says so. It lies in files no backup holds, under the account that made it, and goes when it
//  was sent, when the worker removes it, on signing out, when the session was ended for safety, and when someone else signs in
//  here. A session that only ran out leaves it for the same person; the kept homes go with every session.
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
    private(set) var routes: [CrewDayKeptRoute]
    /// The one on its way now.
    private(set) var sending: String?
    /// Sent since the app was opened: the page of the stop says so, and closes.
    private(set) var sent: Set<String> = []
    /// A stop that was reported before this one arrived: the first report is what the household sees.
    private(set) var reportedBefore: Set<String> = []
    /// The server said "wait": something else at that home goes first.
    private(set) var behind: Set<String> = []

    /// Work that was stopped here and that the server doesn't have yet. It goes before a report of the same home.
    let stops = CrewDayStops()

    /// The manager's number of a day, by its reader and day, as it was last read: a stop can outlive its kept route.
    var managers: [String: CrewDayPhoneDTO] = [:]
    /// How often something was taken away since the app was opened: an answer to a read begun before is thrown away.
    var losses = 0
    var routeLosses: [String: (who: CrewDayAsked, closed: Bool)] = [:]
    /// The days, by reader, for which the last word was that there is no number.
    var numberless: Set<String> = []

    /// Stops whose address the server opens no more, with what they are called instead. A form that is open still has the old one.
    @ObservationIgnored var closed: [String: String] = [:]
    /// Made before the phone's first unlock, for a call: nothing could be read yet.
    @ObservationIgnored private var isLocked: Bool
    /// The stops whose form is open now, with their day.
    @ObservationIgnored private(set) var changing: [String: String] = [:]
    /// The report read in its sheet: its place on the page stays while it goes, so the sheet can say that it went.
    var reading: String?
    @ObservationIgnored private let background = CrewDayBackgroundTime("Crew Day report")
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var again: Task<Void, Never>?
    @ObservationIgnored private var opening: (any NSObjectProtocol)?
    /// Waits for the end of a day that is kept here.
    @ObservationIgnored private var dayEnds: Task<Void, Never>?
    private static let month: TimeInterval = 30 * 24 * 60 * 60

    init() {
        isLocked = CrewDayReportFiles.isLocked
        all = CrewDayReportFiles.all(since: Date(timeIntervalSinceNow: -Self.month))
        routes = CrewDayReportFiles.routes()
        opening = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.tidy()
                self?.sendWaiting()
            }
        }
        stops.reports = self
        stops.onArrived = { [weak self] in self?.sendReports() }
        stops.onLost = { [weak self] in self?.lost($0) }
        watch()
        tidy()
        settle()
    }

    /// Reads what was closed at the start, once it opens, so nothing new is written over it.
    func readWhatWasLocked() {
        guard isLocked, !CrewDayReportFiles.isLocked else { return }
        isLocked = false
        let kept = CrewDayReportFiles.all(since: Date(timeIntervalSinceNow: -Self.month))
        all += kept.filter { one in !all.contains { $0.homeId == one.homeId && $0.account == one.account } }
        stops.readAgain()
        routes += CrewDayReportFiles.routes().filter { one in !routes.contains { $0.dayId == one.dayId && $0.date == one.date } }
        tidy()
    }

    var account: String? {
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
    func replace(_ report: CrewDayReport, requireWrite: Bool = false) -> Bool {
        guard mayKeep(for: report.account) else { return false }
        var report = report
        if let place = closed[report.homeId], !report.place.hasSuffix(place) { report.place = place }
        // A form that is still open can't bring the crew's words back.
        let before = all.first { $0.homeId == report.homeId && $0.account == report.account }
        if report.hasEnded || before?.isTrimmed == true { report = report.trimmed() }
        let written = CrewDayReportFiles.write(report)
        guard written || !requireWrite else { return false }
        all.removeAll { $0.homeId == report.homeId && $0.account == report.account }
        all.append(report)
        return written
    }

    /// A form can still be open, in another window too, when its worker signs out: nothing is written down again after that.
    private func mayKeep(for owner: String) -> Bool {
        account.map { $0 == owner } ?? !leavesNothing
    }

    /// The stop's report, or a new one for it; nil while nobody is signed in. `isLate`: its day is over.
    func started(_ work: CrewDayWork, isLate: Bool) -> CrewDayReport? {
        readWhatWasLocked()
        guard let account, mayWork(on: work.dayId) else { return nil }
        var kept = report(of: work.homeId)
        if let needs = work.proofNeeded, !needs.isEmpty { kept?.proofNeeded = needs }
        if let kept, kept.isTrimmed == true { return kept }
        var report = kept ?? CrewDayReport(homeId: work.homeId, account: account, dayId: work.dayId, place: work.place)
        let stop = routes.flatMap(\.stops).first { $0.homeId == work.homeId }
        report.place = work.place
        report.label = work.label ?? stop?.label ?? report.label
        report.agreed = work.ticks
        report.proofNeeded = report.proofNeeded ?? work.proofNeeded ?? stop?.proofNeeded
        report.dayEnds = work.onDay?.until ?? stop?.onDay?.until ?? report.dayEnds
        report.begunAt = report.begunAt ?? Date()
        return isLate || work.isLate || report.hasEnded ? report.trimmed() : report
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
        guard let account, mayWork(on: place.dayId), !stops.waits(place.homeId) else { return false }
        stops.keep(.init(
            homeId: place.homeId,
            account: account,
            dayId: place.dayId,
            label: place.label,
            reason: reason,
            note: note,
            pressedAt: Date(),
            manager: manager(of: place.dayId),
            dayEnds: place.until
        ))
        waitForDayEnd(of: routes)
        stops.sendWaiting(now: true)
        return true
    }

    // MARK: Sending it

    /// The worker finished it: it goes now, or as soon as it can.
    func finish(_ report: CrewDayReport) -> Bool {
        guard account == report.account, mayWork(on: report.dayId), !stops.waits(report.homeId) else { return false }
        var report = report
        if report.finishedAt == nil { report.finishedAt = Date() }
        report.stage = .waiting
        report.said = nil
        sent.remove(report.homeId)
        reportedBefore.remove(report.homeId)
        behind.remove(report.homeId)
        guard keep(report) else { return false }
        CrewDayReportReminder.set(for: mine)
        tries = 0
        sendWaiting()
        return true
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
        guard !isLocked, sending == nil, NetworkMonitor.shared.isOnline, nextToSend([]) != nil else { return }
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
            $0.stage == .waiting && changing[$0.homeId] == nil && !failed.contains($0.homeId)
                && !stops.waits($0.homeId) && mayWork(on: $0.dayId)
        }
    }

    /// Its form is open: nothing goes while it changes.
    func startChanging(_ homeId: String, dayId: String) {
        changing[homeId] = dayId
    }

    func stopChanging(_ homeId: String) {
        changing[homeId] = nil
        CrewDayReportReminder.set(for: mine)
        sendWaiting()
    }

    private func send(_ given: CrewDayReport) async -> Bool {
        var report = given
        do {
            let isKnown = !asksFirst(report.homeId)
            if let isOver = try await isHeld(&report) { return isOver }
            // The yes holds only while nothing was taken away and nobody signed in anew: else the next try asks afresh.
            let yes = asked
            for photo in given.photos where photo.path == nil {
                // Its day ended while the photos went up: the next try reads the server's answer as for one that is over.
                if yes != asked || (isKnown && asksFirst(report.homeId)) { return false }
                guard let jpeg = try? Data(contentsOf: CrewDayReportFiles.photo(photo.id, of: report)) else {
                    return stop(&report, .needsYou, "One photo can't be read any more. Take it out and send the report again.")
                }
                let path = try await sendPhoto(jpeg, home: report.homeId, while: yes)
                // Only this photo's place on the server is new; the rest is as its worker left it meanwhile.
                guard var now = stillWaiting(report) else { return true }
                if let at = now.photos.firstIndex(where: { $0.id == photo.id }) { now.photos[at].path = path }
                keep(now)
                report = now
            }
            guard let now = stillWaiting(report) else { return true }
            guard yes == asked else { return false }
            report = now
            let answer = try await sendDone(report, while: yes)
            guard stillWaiting(report) != nil else { return true }
            if report.isAnother(than: answer.home) { reportedBefore.insert(report.homeId) }
            sent.insert(report.homeId)
            remove(report)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            guard stillWaiting(report) != nil else { return true }
            return refused(&report, error)
        }
    }

    /// Only this worker's same waiting report can proceed, with no open edit or outstanding Stop.
    private func stillWaiting(_ report: CrewDayReport) -> CrewDayReport? {
        guard changing[report.homeId] == nil, !stops.waits(report.homeId), let now = self.report(of: report.homeId),
              now.account == report.account, now.dayId == report.dayId, now.finishedAt == report.finishedAt,
              now.stage == .waiting, mayWork(on: now.dayId) else { return nil }
        return now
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
        case .signedOut:
            // Homes kept for a morning without signal go with every session, also one that only ran out.
            (managers, losses) = ([:], losses + 1)
            keepRoutes([])
            if leavesNothing { stay { _ in false } }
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

// MARK: - What the server says to it

extension CrewDayReports {
    /// Whether it may go is asked before a photo leaves the phone, each time: the worker may have been taken off the route since
    /// it was written. Nil when it goes; else whether that is all, or it is tried again later. Where the server says "wait", the
    /// report and its photos stay here until a later try hears a yes.
    private func isHeld(_ report: inout CrewDayReport) async throws -> Bool? {
        // An answer that was overtaken, a yes too, is thrown away and asked for again.
        let home = report.homeId
        let leave = try await current { try await self.leave(for: home) }
        guard stillWaiting(report) != nil else { return true }
        switch leave {
        case .goes:
            behind.remove(report.homeId)
            return nil
        case .waits:
            behind.insert(report.homeId)
            return false
        case let .stays(why):
            return stop(&report, .needsYou, why)
        case .over:
            offTheRoute(report)
            return stop(&report, .needsYou, "No report can be sent for this stop any more.")
        case .gone:
            lost(home: report.homeId)
            return stop(&report, .offRoute, nil)
        case .done:
            // Every photo is up already: it may well be this one that arrived. The server answers the same to one sent twice,
            // and what it has tells.
            if report.photos.allSatisfy({ $0.path != nil }) { return nil }
            // Part of it had gone up: then it is this one that arrived, and only its answer was lost.
            if report.photos.allSatisfy({ $0.path == nil }) { reportedBefore.insert(report.homeId) }
            sent.insert(report.homeId)
            remove(report)
            return true
        }
    }

    /// The home picked another date, or closed: its address closed with it.
    private func offTheRoute(_ report: CrewDayReport) {
        if closed[report.homeId] == nil, !report.place.hasPrefix("Stop ") { closed[report.homeId] = CrewDayReport.namelessPlace }
        leaves(report.homeId)
    }

    private func refused(_ report: inout CrewDayReport, _ error: any Error) -> Bool {
        switch error as? APIError {
        case .forbidden, .notFound, .clientError(status: 410, _):
            lost(home: report.homeId)
            return stop(&report, .offRoute, nil)
        case let .clientError(status, _) where ![408, 429].contains(status):
            if CrewDayErrors.code(error) == "PROOF_MISSING" { report.needsProofNote = true }
            if CrewDayErrors.code(error) == "NOT_ON_ROUTE" { offTheRoute(report) }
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
}

// MARK: - Today's stops

extension CrewDayReports {
    /// A home's own page says it too. None there means none any more: the owner took it off, or the route is somebody else's.
    func heard(manager phone: CrewDayPhoneDTO?, dayId: String) {
        guard let account else { return }
        let key = "\(account) \(dayId)"
        managers[key] = phone
        guard phone == nil else {
            numberless.remove(key)
            return
        }
        // The first word that there is none counts as a loss, so an older answer can't bring one back.
        if numberless.insert(key).inserted { losses += 1 }
        forgetNumbers(days: [dayId])
        guard routes.contains(where: { $0.account == account && $0.dayId == dayId && $0.manager != nil }) else { return }
        for at in routes.indices where routes[at].account == account && routes[at].dayId == dayId {
            routes[at].manager = nil
        }
        CrewDayReportFiles.write(routes)
    }

    /// What a day that has ended leaves here goes from the file at once, or as soon as the app runs again.
    private func tidy() {
        for route in routes where route.stops.allSatisfy(\.isLate) {
            managers["\(route.account) \(route.dayId)"] = nil
        }
        for stop in stops.mine where stop.hasEnded {
            managers["\(stop.account) \(stop.dayId)"] = nil
        }
        stops.forgetManagers { $0.hasEnded }
        keepRoutes(routes)
        for report in all where report.hasEnded && report.isTrimmed != true {
            replace(report)
        }
        waitForDayEnd(of: routes)
    }

    private func waitForDayEnd(of kept: [CrewDayKeptRoute]) {
        dayEnds?.cancel()
        let begun = all.filter { $0.isTrimmed != true }.compactMap(\.dayEnds).filter { $0 > Date() }.min()
        dayEnds = [CrewDayKeptRoute.nextChange(of: kept), begun, stops.nextEnd].compactMap { $0 }.min().map { end in
            Task {
                try? await Task.sleep(for: .seconds(max(1, end.timeIntervalSinceNow)))
                if !Task.isCancelled { tidy() }
            }
        }
    }

    func keepRoutes(_ next: [CrewDayKeptRoute]) {
        let next = CrewDayKeptRoute.kept(next)
        waitForDayEnd(of: next)
        guard next != routes else { return }
        let before = routes.filter { $0.account == account }, after = next.filter { $0.account == account }
        // A home that is gone from here takes the crew's words along from a report that was begun.
        let gone = Set(before.flatMap(\.stops).map(\.homeId)).subtracting(after.flatMap(\.stops).map(\.homeId))
        // A day that is gone, or whose number is: no unsent stop keeps one for it either.
        let numbered = { (kept: [CrewDayKeptRoute]) in Set(kept.filter { $0.manager != nil }.map(\.dayId)) }
        let unnumbered = Set(before.map(\.dayId)).subtracting(after.map(\.dayId))
            .union(numbered(before).subtracting(numbered(after)))
        if !gone.isEmpty || !unnumbered.isEmpty { losses += 1 }
        routes = next
        CrewDayReportFiles.write(next)
        trim { gone.contains($0.homeId) }
        forgetNumbers(of: gone, days: unnumbered)
    }
}
