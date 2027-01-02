//
//  TaskAlertsModel.swift
//  Pantopus
//
//  "Task alerts": up to eight kinds of work, or any task, with one area and one distance. Each kind is a saved search of its
//  own (the list in Saved shows them), and they are saved together or not at all. Nothing that is saved already moves, or
//  starts again after a pause, before the person has read what changes. Mirrors the website's `TaskAlerts` and Android's
//  `TaskAlertsViewModel`.
//

import Foundation
import Observation

/// The kinds of work an alert offers, as the server names them, and how the app says them.
enum TaskAlertKind {
    /// In the order of the filters over the tasks.
    static let offered = GigsCategory.filterCases.filter { $0 != .all }.map(name)

    private static func name(_ kind: GigsCategory) -> String {
        switch kind {
        case .petcare: "Pet Care"
        case .childcare: "Child Care"
        case .tech: "Tech Support"
        case .eventHelp: "Event Help"
        default: kind.label
        }
    }

    /// Nil is any task. A kind saved elsewhere that isn't offered here keeps its own name.
    static func label(_ name: String?) -> String {
        guard let name else { return "Any task" }
        return offered.contains(name) ? GigsCategory.from(backendKey: name).label : name
    }

    /// "Handyman, Gardening, and Moving"
    static func list(_ searches: [GigSavedSearchDTO]) -> String {
        searches.map { label($0.category) }.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
    }
}

extension GigSavedSearchDTO {
    /// About 300 feet: an area read again is the same one.
    private static let samePlace = 0.001

    /// Saved by kind only. One with words, a price, a schedule or a pay type is another search and stays in Saved.
    fileprivate var isPlain: Bool {
        (search ?? "").isEmpty && minPrice == nil && maxPrice == nil && scheduleType == nil && payType == nil
            && latitude != nil && longitude != nil
    }

    var miles: Double {
        radiusMiles ?? 0
    }

    var tells: Bool {
        notify ?? true
    }

    func isNear(latitude: Double, longitude: Double) -> Bool {
        guard let mine = self.latitude, let other = self.longitude else { return false }
        return abs(mine - latitude) < Self.samePlace && abs(other - longitude) < Self.samePlace
    }

    /// The same alert: one area, one distance, one setting.
    func isWith(_ other: GigSavedSearchDTO) -> Bool {
        guard let latitude = other.latitude, let longitude = other.longitude else { return false }
        return isNear(latitude: latitude, longitude: longitude) && miles == other.miles && tells == other.tells
    }
}

/// Every kind saved with the same area, distance and setting.
struct TaskAlert: Identifiable, Equatable {
    var searches: [GigSavedSearchDTO]

    var id: String {
        searches.map(\.id).joined(separator: ",")
    }

    var title: String {
        TaskAlertKind.list(searches)
    }

    /// "25 mi · Paused"
    var line: String {
        let parts: [String?] = [TaskAlertsModel.distance(searches[0].miles), searches[0].tells ? nil : "Paused"]
        return parts.compactMap(\.self).joined(separator: " \u{00B7} ")
    }

    static func all(in searches: [GigSavedSearchDTO]) -> [TaskAlert] {
        var alerts: [TaskAlert] = []
        for one in searches where one.isPlain {
            if let index = alerts.firstIndex(where: { $0.searches[0].isWith(one) }) {
                alerts[index].searches.append(one)
            } else {
                alerts.append(TaskAlert(searches: [one]))
            }
        }
        return alerts.map { TaskAlert(searches: $0.searches.sorted { rank($0) < rank($1) }) }
    }

    /// Kinds are read in the order they are offered.
    private static func rank(_ search: GigSavedSearchDTO) -> Int {
        guard let kind = search.category else { return -1 }
        return TaskAlertKind.offered.firstIndex(of: kind) ?? TaskAlertKind.offered.count
    }
}

@Observable
@MainActor
final class TaskAlertsModel {
    enum Phase { case loading, failed, loaded }

    /// The center of the search.
    struct Center: Equatable {
        let latitude: Double
        let longitude: Double
        let name: String
    }

    /// What is saved already and would change: read by the person before it does.
    struct Question: Identifiable {
        let id = UUID()
        fileprivate let now: [GigSavedSearchDTO?]
        let title: String
        let words: String
    }

    static let most = 8
    private static let distances: [Double] = [5, 10, 25, 50]

    private(set) var phase = Phase.loading
    private(set) var alerts: [TaskAlert] = []
    /// The alert being changed, as it was when it was opened.
    private(set) var opened: [GigSavedSearchDTO] = []
    private(set) var kinds: [String] = []
    private(set) var isAny = false
    private(set) var miles: Double = 10
    private(set) var tells = true
    private(set) var center: Center?
    private(set) var isBusy = false
    private(set) var problem: String?
    var question: Question?
    var toast: ToastMessage?

    private let api: APIClient
    private let findArea: @MainActor () async -> ShopArea?
    /// A newer area, or another alert, is chosen: an older search for the area says nothing any more.
    @ObservationIgnored private var centerRead = 0

    init(api: APIClient = .shared, findArea: (@MainActor () async -> ShopArea?)? = nil) {
        self.api = api
        self.findArea = findArea ?? { await ShopArea.find(api: api) }
    }

    // MARK: - What the page shows

    var isNew: Bool {
        opened.isEmpty
    }

    /// Those offered, and one of this alert that was saved elsewhere.
    var offered: [String] {
        TaskAlertKind.offered + kinds.filter { !TaskAlertKind.offered.contains($0) }
            + opened.compactMap(\.category).filter { !TaskAlertKind.offered.contains($0) && !kinds.contains($0) }
    }

    var offeredMiles: [Double] {
        Set(Self.distances + [miles]).sorted()
    }

    var others: [TaskAlert] {
        let mine = Set(opened.map(\.id))
        return alerts.filter { alert in !alert.searches.contains { mine.contains($0.id) } }
    }

    var canSave: Bool {
        !isBusy && center != nil && (isAny || !kinds.isEmpty)
    }

    nonisolated static func distance(_ miles: Double) -> String {
        "\(miles.formatted(.number.precision(.fractionLength(0...1)))) mi"
    }

    // MARK: - Reading

    func load() async {
        if phase != .loaded { phase = .loading }
        if isNew, center == nil { Task { await findCenter() } }
        do {
            try await read()
            phase = .loaded
        } catch {
            if phase != .loaded { phase = .failed }
        }
    }

    private func read() async throws {
        let answer: GigSavedSearchListResponse = try await api.request(GigSavedSearchesEndpoints.list())
        alerts = TaskAlert.all(in: answer.searches)
    }

    /// The area the person chose for the app, else an address they saved, else where the phone is; it asks nobody.
    func findCenter() async {
        centerRead += 1
        let mine = centerRead
        guard let area = await findArea(), mine == centerRead else { return }
        // Only "Camas, WA" is a name; the others are said in a sentence.
        let name = area.name == ShopArea.here ? "Your area" : area.name.prefix(1).uppercased() + area.name.dropFirst()
        center = Center(latitude: area.point.latitude, longitude: area.point.longitude, name: name)
    }

    // MARK: - Choosing

    func toggleAny() {
        problem = nil
        isAny.toggle()
        kinds = []
    }

    func toggle(_ kind: String) {
        problem = nil
        isAny = false
        if let index = kinds.firstIndex(of: kind) {
            kinds.remove(at: index)
        } else if kinds.count < Self.most {
            kinds.append(kind)
        }
    }

    func choose(miles: Double) {
        problem = nil
        self.miles = miles
    }

    func setTells(_ on: Bool) {
        problem = nil
        tells = on
    }

    /// Puts a saved alert in the form.
    func edit(_ alert: TaskAlert) {
        guard !isBusy, let first = alert.searches.first, let latitude = first.latitude, let longitude = first.longitude else { return }
        centerRead += 1
        problem = nil
        opened = alert.searches
        kinds = alert.searches.compactMap(\.category)
        isAny = alert.searches.contains { $0.category == nil }
        miles = first.miles
        tells = first.tells
        center = Center(latitude: latitude, longitude: longitude, name: "The area you saved")
    }

    // MARK: - Saving

    /// What to say once it is saved; nil when it isn't, or when something has to be read first.
    func save() async -> ToastMessage? {
        guard canSave, let center else { return nil }
        isBusy = true
        problem = nil
        defer { isBusy = false }
        do {
            let now = try await send(center, previous: nil)
            let changes = now.compactMap(\.self).filter { one in
                // Saved with other settings, and not as part of the alert this page opened just as it is.
                let isAsChosen = one.isNear(latitude: center.latitude, longitude: center.longitude)
                    && one.miles == miles && one.tells == tells
                return !isAsChosen && !opened.contains { $0.id == one.id && $0.isWith(one) }
            }
            if changes.isEmpty { return try await apply(now, center) }
            question = ask(changes, now: now, center)
        } catch {
            await fail(error)
        }
        return nil
    }

    /// The person read what changes, and wants it.
    func changeAndSave(_ question: Question) async -> ToastMessage? {
        guard canSave, let center else { return nil }
        isBusy = true
        problem = nil
        defer { isBusy = false }
        do {
            return try await apply(question.now, center)
        } catch {
            await fail(error)
            return nil
        }
    }

    private func send(_ center: Center, previous: [SeveralTaskSearchesBody.Previous]?) async throws -> [GigSavedSearchDTO?] {
        let body = SeveralTaskSearchesBody(
            categories: isAny ? nil : kinds,
            latitude: center.latitude,
            longitude: center.longitude,
            radiusMiles: miles,
            notify: tells,
            previous: previous
        )
        let answer: SeveralTaskSearchesResponse = try await api.request(GigSavedSearchesEndpoints.several(body))
        return answer.searches
    }

    private func apply(_ now: [GigSavedSearchDTO?], _ center: Center) async throws -> ToastMessage {
        let previous = now.compactMap(\.self).compactMap { one -> SeveralTaskSearchesBody.Previous? in
            guard let version = one.version, let latitude = one.latitude, let longitude = one.longitude else { return nil }
            return .init(
                id: one.id,
                version: version,
                category: one.category,
                latitude: latitude,
                longitude: longitude,
                radiusMiles: one.miles,
                notify: one.tells
            )
        }
        _ = try await send(center, previous: previous)
        // The kinds taken out of this alert go once the rest is safe.
        let wanted: [String?] = isAny ? [nil] : kinds
        var kept = 0
        for one in opened where !wanted.contains(one.category) {
            do {
                try await api.request(GigSavedSearchesEndpoints.delete(id: one.id))
            } catch {
                kept += 1
            }
        }
        if kept > 0 {
            return ToastMessage(text: "Saved, but a kind you took out is still on. You can delete it in Saved.", kind: .error)
        }
        return ToastMessage(
            text: tells ? "Alert saved. We\u{2019}ll tell you when a match is posted." : "Saved, without notifications.",
            kind: .success
        )
    }

    private func ask(_ changes: [GigSavedSearchDTO], now: [GigSavedSearchDTO?], _ center: Center) -> Question {
        let one = changes.count == 1
        let lines = changes.map { search in
            let parts: [String?] = [
                TaskAlertKind.label(search.category),
                Self.distance(search.miles),
                search.isNear(latitude: center.latitude, longitude: center.longitude) ? nil : "another area",
                search.tells ? nil : "paused"
            ]
            return parts.compactMap(\.self).joined(separator: " \u{00B7} ")
        }
        let starts = tells && changes.contains { !$0.tells }
        let effect = "Saving changes \(one ? "it" : "them") to what you chose here"
            + (starts ? ", and turns notifications on again." : ".")
        return Question(
            now: now,
            title: "You have \(one ? "an alert" : "alerts") for this already",
            words: (lines + [effect]).joined(separator: "\n")
        )
    }

    private func fail(_ error: any Error) async {
        let lost = "We couldn\u{2019}t save your alert. Your choices are still here."
        guard let refusal = error as? APIError, refusal.isPlainNo else {
            problem = lost
            return
        }
        switch MoneyErrorBody.from(error)?.code {
        case "TASK_SEARCH_CHANGED":
            problem = "Your alerts changed somewhere else. Look at them on this page, then save again."
            try? await read()
        case "TASK_SEARCH_LIMIT":
            problem = "Nothing was saved. You can keep up to 20 saved searches, and these would be more. Choose fewer, "
                + "or delete some in Saved."
        default:
            // A server from before this page: one kind at a time, as until now.
            if case .notFound = refusal {
                problem = "You can\u{2019}t save several kinds at once yet. Save one at a time from the filters in Tasks."
            } else {
                problem = refusal.errorDescription ?? lost
            }
        }
    }

    // MARK: - Pausing

    func setNotify(_ alert: TaskAlert, to on: Bool) async {
        guard !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        var failed = false
        for one in alert.searches {
            do {
                let _: GigSavedSearchSaveResponse = try await api.request(
                    GigSavedSearchesEndpoints.update(id: one.id, body: UpdateGigSavedSearchBody(notify: on))
                )
            } catch {
                failed = true
            }
        }
        try? await read()
        if failed {
            let words = on ? "We couldn\u{2019}t start all of it again. Try once more."
                : "We couldn\u{2019}t pause all of it. Try once more."
            toast = ToastMessage(text: words, kind: .error)
        } else {
            toast = ToastMessage(text: on ? "On again." : "Paused.", kind: .success)
        }
    }
}
