//
//  CrewDayStops.swift
//  Pantopus
//
//  Work that was stopped on this phone, kept until the server has it. Stop is often pressed where there is no signal, and
//  somebody may be hurt: it is written down first, tried at once and again, and goes before anything else about that home.
//  Until the server answers, nobody is known to have been told, and every page says so. `CrewDayReports` holds this and
//  decides whose stops may stay here, by the same rules as the reports.
//

import Foundation
import Observation
import UIKit
import UserNotifications

/// One press of Stop. No street is kept, only the home's name on the day.
struct CrewDayKeptStop: Codable, Equatable, Identifiable {
    let homeId: String
    let account: String
    let dayId: String
    /// "Home B".
    let label: String
    let reason: CrewDayStopReason
    var note = ""
    /// By this phone's clock.
    let pressedAt: Date
    /// Whom to call about it, as it was known at the press. It goes when the day ends, with the server's final no, and once the
    /// day isn't theirs any more; the worker's own words stay until it's sent.
    var manager: CrewDayPhoneDTO?
    /// The end of its day where the visit is; nil where the server didn't say.
    var dayEnds: Date?
    /// Why the server didn't take it, in its words. It isn't sent again.
    var said: String?

    var id: String {
        homeId
    }

    var isWaiting: Bool {
        said == nil
    }

    /// Without the server's own end of the day, the end of the day it was pressed on.
    var hasEnded: Bool {
        if let dayEnds { return Date() >= dayEnds }
        return !Calendar.current.isDate(pressedAt, inSameDayAs: Date())
    }

    var body: CrewDayStopBody {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return CrewDayStopBody(reason: reason.rawValue, note: words.isEmpty ? nil : words, capturedAt: pressedAt.formatted(.iso8601))
    }
}

/// A stop the server has: what became of it, in its words, until they are read.
struct CrewDayHeardStop: Equatable, Identifiable {
    let homeId: String
    let account: String
    let dayId: String
    let label: String
    let text: String

    var id: String {
        homeId
    }
}

extension CrewDayHomeDTO {
    /// Work has begun here.
    var isStarted: Bool {
        startedText != nil
    }
}

/// A home where Stop can be pressed: from its page, or from what this phone keeps of today's route.
struct CrewDayStopPlace: Hashable, Identifiable {
    let homeId: String
    let dayId: String
    /// "Home B": what is kept with the stop.
    let label: String
    /// As it is shown while choosing. An address only on a page that shows it.
    let name: String
    let isStarted: Bool
    let reasons: [CrewDayStopReason]
    /// The end of its day, by the server.
    let until: Date?
    private let details: String?

    /// What tells it from the others where no address may be shown.
    var line: String? {
        let parts = [isStarted ? "Work started" : nil, details].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ". ")
    }

    var id: String {
        homeId
    }

    init(_ home: CrewDayHomeDTO, dayId: String) {
        homeId = home.id
        self.dayId = dayId
        label = home.label
        name = home.shownName
        isStarted = home.isStarted
        reasons = CrewDayStopReason.allCases.filter { $0.isEarly || home.isStarted }
        until = CrewDayWork.OnDay(home.onDay)?.until
        details = home.details
    }

    @MainActor
    init?(_ work: CrewDayWork, on date: String) {
        reasons = work.reasons(on: date)
        guard !reasons.isEmpty else { return nil }
        homeId = work.homeId
        dayId = work.dayId
        label = work.label ?? work.place
        name = work.place
        isStarted = work.isStarted == true
        until = work.onDay?.until
        details = work.line
    }
}

@Observable
@MainActor
final class CrewDayStops {
    /// Everybody's on this phone.
    private var all: [CrewDayKeptStop]
    private var arrived: [CrewDayHeardStop] = []
    /// A Stop invalidates an earlier open report and any outstanding upload for that home.
    private var reviews: [String: (account: String, token: UUID)] = [:]
    private var failures: [String: (account: String, issue: SaveIssue)] = [:]

    enum SaveIssue: Equatable {
        case keeping, takingBack, acknowledging, received
    }

    /// Homes the server has a stop of, with their day, until the route is read again: what is kept of it still has them open.
    private(set) var taken: [String: String] = [:]
    /// The one on its way now.
    private(set) var sending: String?
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var again: Task<Void, Never>?
    @ObservationIgnored private let background = CrewDayBackgroundTime("Crew Day stop")
    @ObservationIgnored weak var reports: CrewDayReports?
    /// The server says that this home isn't theirs any more.
    @ObservationIgnored var onLost: (@MainActor (CrewDayKeptStop) -> Void)?
    /// As long as a report is kept.
    private static let month: TimeInterval = 30 * 24 * 60 * 60

    init() {
        all = Self.read()
        // Older than a month: gone from the phone too.
        if all.count != CrewDayReportFiles.stops().count { CrewDayReportFiles.write(all) }
    }

    private static func read() -> [CrewDayKeptStop] {
        CrewDayReportFiles.stops().filter { $0.pressedAt.timeIntervalSinceNow > -month }
    }

    /// What couldn't be read before the phone's first unlock.
    func readAgain() {
        all += Self.read().filter { one in !all.contains { $0.homeId == one.homeId && $0.account == one.account } }
    }

    private var account: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// The signed-in worker's: those nobody knows of first, then the refused ones, each oldest first.
    var mine: [CrewDayKeptStop] {
        guard let account else { return [] }
        let stops = all.filter { $0.account == account }.sorted { $0.pressedAt < $1.pressedAt }
        return stops.filter(\.isWaiting) + stops.filter { !$0.isWaiting }
    }

    var heard: [CrewDayHeardStop] {
        guard let account else { return [] }
        return arrived.filter { $0.account == account }
    }

    func stop(of homeId: String) -> CrewDayKeptStop? {
        mine.first { $0.homeId == homeId }
    }

    /// Only pending Stops are retried, but a final refusal also holds its report until the worker reads it.
    func waits(_ homeId: String) -> Bool {
        stop(of: homeId) != nil
    }

    func isUnconfirmed(_ homeId: String) -> Bool {
        guard let stop = stop(of: homeId) else { return false }
        return issue(for: stop) != .received
    }

    func review(of homeId: String) -> UUID? {
        guard let review = reviews[homeId], review.account == account else { return nil }
        return review.token
    }

    // MARK: Writing it down

    func issue(for stop: CrewDayKeptStop) -> SaveIssue? {
        guard stop.account == account, let failure = failures[stop.homeId], failure.account == stop.account else { return nil }
        return failure.issue
    }

    /// Publishing the Stop first holds this home under the same main actor as dispatch. No suspension before both saves.
    func keep(_ stop: CrewDayKeptStop) {
        reviews[stop.homeId] = (stop.account, UUID())
        all.removeAll { $0.homeId == stop.homeId && $0.account == stop.account }
        all.append(stop)
        save(stop)
    }

    /// Even without room for one, attempt the other. The urgent Stop can still leave while saving is retried.
    private func save(_ stop: CrewDayKeptStop) {
        let keptStop = write()
        let keptDraft = reports?.keepDraft(after: stop) == true
        failures[stop.homeId] = keptStop && keptDraft ? nil : (stop.account, .keeping)
    }

    func retrySaving(_ stop: CrewDayKeptStop, issue: SaveIssue, session: Int) {
        guard session == AuthManager.shared.requestSessionGeneration, self.stop(of: stop.homeId) == stop,
              self.issue(for: stop) == issue else { return }
        if issue == .keeping { save(stop) } else { dismiss(stop, for: issue) }
    }

    /// A deliberate take-back cancels the Stop only. The report still needs review and another press of Send.
    func takeBack(_ stop: CrewDayKeptStop, session: Int) {
        guard session == AuthManager.shared.requestSessionGeneration, stop.isWaiting,
              sending != stop.homeId, issue(for: stop) != .received else { return }
        dismiss(stop, for: .takingBack)
    }

    func acknowledge(_ stop: CrewDayKeptStop, session: Int) {
        guard session == AuthManager.shared.requestSessionGeneration, !stop.isWaiting else { return }
        dismiss(stop, for: .acknowledging)
    }

    /// Even after a restart with an older pending Stop, require a durable draft before removing its block.
    private func dismiss(_ stop: CrewDayKeptStop, for reason: SaveIssue) {
        guard self.stop(of: stop.homeId) == stop else { return }
        guard reports?.keepDraft(after: stop) == true, removeSaved(stop) else {
            failures[stop.homeId] = (stop.account, reason)
            reminders()
            return
        }
        failures[stop.homeId] = nil
        reviews[stop.homeId] = (stop.account, UUID())
        reminders()
    }

    private func removeSaved(_ stop: CrewDayKeptStop) -> Bool {
        guard self.stop(of: stop.homeId) == stop else { return false }
        let remaining = all.filter { $0 != stop }
        guard CrewDayReportFiles.write(remaining) else { return false }
        all = remaining
        return true
    }

    /// The manager number may disappear during a send. A replacement press still needs its own answer.
    private func pending(_ stop: CrewDayKeptStop) -> CrewDayKeptStop? {
        guard let current = self.stop(of: stop.homeId), current.isWaiting, current.account == stop.account,
              current.dayId == stop.dayId, current.pressedAt == stop.pressedAt,
              current.reason == stop.reason, current.note == stop.note else { return nil }
        return current
    }

    /// The manager's number goes with the end of the day, and at once with a home that isn't theirs any more.
    func forgetManagers(of isMeant: (CrewDayKeptStop) -> Bool) {
        guard all.contains(where: { $0.manager != nil && isMeant($0) }) else { return }
        for at in all.indices where isMeant(all[at]) {
            all[at].manager = nil
        }
        write()
    }

    /// When the next of these days ends, while a number still lies here.
    var nextEnd: Date? {
        all.filter { $0.manager != nil }.compactMap(\.dayEnds).filter { $0 > Date() }.min()
    }

    func read(_ heard: CrewDayHeardStop) {
        arrived.removeAll { $0 == heard }
    }

    func wasRead(dayId: String) {
        taken = taken.filter { $0.value != dayId }
    }

    func keepOnly(_ stays: (String) -> Bool) {
        reviews = reviews.filter { stays($0.value.account) }
        failures = failures.filter { stays($0.value.account) }
        arrived.removeAll { !stays($0.account) }
        guard all.contains(where: { !stays($0.account) }) else { return }
        all.removeAll { !stays($0.account) }
        write()
    }

    @discardableResult
    private func write() -> Bool {
        let written = CrewDayReportFiles.write(all)
        reminders()
        return written
    }

    private func reminders() {
        CrewDayStopReminder.set(for: mine.filter { canSend($0) })
    }

    func canSend(_ stop: CrewDayKeptStop) -> Bool {
        switch issue(for: stop) {
        case nil, .keeping: stop.isWaiting
        case .takingBack, .acknowledging, .received: false
        }
    }

    // MARK: Sending it

    /// Sends what waits, one after another. `now`: somebody pressed for it, so it is tried whatever the phone thinks of its
    /// connection.
    func sendWaiting(now: Bool = false) {
        // Migrate a waiting report left behind an older Stop, including when this app opens offline.
        for stop in mine where issue(for: stop) == nil && reports?.report(of: stop.homeId)?.stage == .waiting {
            save(stop)
        }
        guard sending == nil, now || NetworkMonitor.shared.isOnline, let first = next([]) else { return }
        again?.cancel()
        background.begin()
        sending = first.homeId
        Task {
            var failed: Set<String> = []
            while let stop = next(failed) {
                sending = stop.homeId
                if await send(stop) { tries = 0 } else { failed.insert(stop.homeId) }
            }
            sending = nil
            background.end()
            if !failed.isEmpty { tryLater() }
        }
    }

    private func next(_ failed: Set<String>) -> CrewDayKeptStop? {
        mine.first { canSend($0) && !failed.contains($0.homeId) && reports?.mayWork(on: $0.dayId) == true }
    }

    /// False without an answer: it stays and goes again, the same as it is. A refusal is final.
    private func send(_ stop: CrewDayKeptStop) async -> Bool {
        do {
            guard let reports else { return false }
            let reader = reports.asked
            let endpoint = CrewDayStopEndpoints.stop(home: stop.homeId, stop.body) { [weak self] in
                guard let self, let current = pending(stop), canSend(current),
                      reader.account == stop.account, reports.mayWork(on: stop.dayId, since: reader) else { throw CancellationError() }
            }
            let answer: CrewDayStopAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
            // Signed out meanwhile: nothing of it is shown to whoever comes next.
            guard let current = pending(stop) else { return true }
            dismiss(current, for: .received)
            taken[stop.homeId] = stop.dayId
            if let text = answer.stopSent?.text, !text.isEmpty {
                arrived.removeAll { $0.homeId == stop.homeId }
                arrived.append(
                    .init(homeId: stop.homeId, account: stop.account, dayId: stop.dayId, label: stop.label, text: text)
                )
            }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            guard pending(stop) != nil else { return true }
            guard Self.isFinal(error) else { return false }
            switch error as? APIError {
            case .forbidden, .notFound, .clientError(status: 410, _): onLost?(stop)
            default: break
            }
            if var now = pending(stop) {
                now.said = CrewDayErrors.message(error)
                // The number goes with a final no. Where the day is still theirs, its route says it again.
                now.manager = nil
                keep(now)
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            }
            return true
        }
    }

    private static func isFinal(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .forbidden, .notFound: true
        case let .clientError(status, _): ![408, 429].contains(status)
        default: false
        }
    }

    /// Sooner than a report: after ten seconds, then a little later each time, at least once a minute.
    private func tryLater() {
        tries += 1
        let wait = min(10 * tries, 60)
        again?.cancel()
        again = Task {
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled else { return }
            sendWaiting()
        }
    }
}

/// A little time to finish when the app is left; the system ends an app that keeps it too long.
@MainActor
final class CrewDayBackgroundTime {
    private let name: String
    private var hold = UIBackgroundTaskIdentifier.invalid

    init(_ name: String) {
        self.name = name
    }

    func begin() {
        end()
        hold = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            Task { @MainActor in self?.end() }
        }
    }

    func end() {
        guard hold != .invalid else { return }
        UIApplication.shared.endBackgroundTask(hold)
        hold = .invalid
    }
}

/// This phone sends nothing while the app is closed, so five minutes after a stop that hasn't gone it says so, where
/// notifications are allowed. It names no home and no reason: it can be read on a locked screen.
@MainActor
enum CrewDayStopReminder {
    private nonisolated static let identifier = "crewDay.stop.unsent"
    private static let after: TimeInterval = 5 * 60
    private static var asks = 0

    static func set(for stops: [CrewDayKeptStop]) {
        asks += 1
        let ask = asks
        NotificationLine.ask { $0.removePendingNotificationRequests(withIdentifiers: [identifier]) }
        guard stops.contains(where: \.isWaiting) else { return }
        Task {
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            // Sent while the system answered.
            guard ask == asks, [.authorized, .provisional].contains(settings.authorizationStatus) else { return }
            let content = UNMutableNotificationContent()
            content.title = "Your stop hasn't been sent"
            content.body = "Call your manager. Open Pantopus where you have signal to send it."
            content.sound = .default
            await NotificationLine.add(UNNotificationRequest(
                identifier: identifier,
                content: content,
                trigger: UNTimeIntervalNotificationTrigger(timeInterval: after, repeats: false)
            ))
        }
    }
}
