//
//  CrewDayReportFiles.swift
//  Pantopus
//
//  Where an unsent report lies: a folder of its own for each, with its words and its pictures. No backup holds it, and it
//  is closed until the phone was unlocked once. And the reminder that it is still here.
//

import CryptoKit
import Foundation
import UserNotifications

enum CrewDayReportFiles {
    private static let words = "report.json"
    private static let routesFile = "routes.json"
    private static let stopsFile = "stops.json"

    private static var root: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("CrewDayReports", isDirectory: true)
    }

    private static func folder(_ report: CrewDayReport) -> URL {
        folder(account: report.account, home: report.homeId)
    }

    private static func folder(account: String, home: String) -> URL {
        let name = SHA256.hash(data: Data("\(account) \(home)".utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appendingPathComponent(name, isDirectory: true)
    }

    static func hasReport(account: String, home: String) -> Bool {
        FileManager.default.fileExists(atPath: folder(account: account, home: home).appendingPathComponent(words).path)
    }

    static func photo(_ id: String, of report: CrewDayReport) -> URL {
        folder(report).appendingPathComponent(id).appendingPathExtension("jpg")
    }

    /// What is kept. A folder nobody changed since `oldest` goes for good, its pictures and its address with it. One that
    /// can't be read goes by its own date: before the phone's first unlock even a new report can't be read.
    static func all(since oldest: Date) -> [CrewDayReport] {
        let folders = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return folders.filter { ![routesFile, stopsFile].contains($0.lastPathComponent) }.compactMap { folder in
            let report = (try? Data(contentsOf: folder.appendingPathComponent(words)))
                .flatMap { try? JSONDecoder().decode(CrewDayReport.self, from: $0) }
            let changed = report?.changedAt
                ?? (try? FileManager.default.attributesOfItem(atPath: folder.path)[.modificationDate]) as? Date
            if let changed, changed < oldest {
                try? FileManager.default.removeItem(at: folder)
                return nil
            }
            return report
        }
    }

    /// Something lies here that can't be read: the phone wasn't unlocked since it started.
    static var isLocked: Bool {
        let inside = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return inside.map { [routesFile, stopsFile].contains($0.lastPathComponent) ? $0 : $0.appendingPathComponent(words) }
            .contains { file in
                FileManager.default.fileExists(atPath: file.path) && (try? Data(contentsOf: file)) == nil
            }
    }

    // MARK: Today's stops

    static func routes() -> [CrewDayKeptRoute] {
        list(routesFile)
    }

    static func write(_ routes: [CrewDayKeptRoute]) {
        write(list: routes, to: routesFile)
    }

    // MARK: Stops the server doesn't have

    static func stops() -> [CrewDayKeptStop] {
        list(stopsFile)
    }

    @discardableResult
    static func write(_ stops: [CrewDayKeptStop]) -> Bool {
        write(list: stops, to: stopsFile)
    }

    private static func list<Row: Decodable>(_ name: String) -> [Row] {
        guard let data = try? Data(contentsOf: root.appendingPathComponent(name)) else { return [] }
        return (try? JSONDecoder().decode([Row].self, from: data)) ?? []
    }

    @discardableResult
    private static func write(list rows: [some Encodable], to name: String) -> Bool {
        let file = root.appendingPathComponent(name)
        if rows.isEmpty {
            guard FileManager.default.fileExists(atPath: file.path) else { return true }
            do {
                try FileManager.default.removeItem(at: file)
                return true
            } catch { return false }
        }
        guard let data = try? JSONEncoder().encode(rows) else { return false }
        return write(data, to: file)
    }

    // MARK: Reports

    static func write(_ report: CrewDayReport) -> Bool {
        guard let data = try? JSONEncoder().encode(report) else { return false }
        return write(data, to: folder(report).appendingPathComponent(words))
    }

    static func write(_ jpeg: Data, as id: String, of report: CrewDayReport) -> Bool {
        write(jpeg, to: photo(id, of: report))
    }

    static func removePhoto(_ id: String, of report: CrewDayReport) {
        try? FileManager.default.removeItem(at: photo(id, of: report))
    }

    static func remove(_ report: CrewDayReport) {
        try? FileManager.default.removeItem(at: folder(report))
    }

    private static func write(_ data: Data, to file: URL) -> Bool {
        do {
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(),
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
            )
            var kept = root
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try kept.setResourceValues(values)
            try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        } catch {
            return false
        }
    }
}

/// One reminder in the evening while a finished report is still on this phone, where notifications are allowed. It names
/// no home: it can be read on a locked screen.
@MainActor
enum CrewDayReportReminder {
    private nonisolated static let identifier = "crewDay.report.unsent"
    private static let hour = 20
    private static var asks = 0

    static func set(for reports: [CrewDayReport]) {
        asks += 1
        let ask = asks
        // One reopened to change it was finished too, and is easily taken for sent.
        let count = reports.filter { [.waiting, .needsYou].contains($0.stage) || ($0.stage == .draft && $0.finishedAt != nil) }.count
        NotificationLine.ask { $0.removePendingNotificationRequests(withIdentifiers: [identifier]) }
        guard count > 0 else { return }
        Task {
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            // Sent, or another one kept, while the system answered: that one counts.
            guard ask == asks, [.authorized, .provisional].contains(settings.authorizationStatus), let when = next() else { return }
            let content = UNMutableNotificationContent()
            content.title = count == 1 ? "A finished stop hasn't been sent" : "\(count) finished stops haven't been sent"
            content.body = "Open Pantopus where you have signal. The household hasn't been told yet."
            content.sound = .default
            let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: when)
            await NotificationLine.add(UNNotificationRequest(
                identifier: identifier,
                content: content,
                trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
            ))
        }
    }

    /// Eight this evening, or in an hour when that has passed.
    private static func next() -> Date? {
        let now = Date()
        guard let evening = Calendar.current.date(bySettingHour: hour, minute: 0, second: 0, of: now) else { return nil }
        return evening > now ? evening : now.addingTimeInterval(60 * 60)
    }
}
