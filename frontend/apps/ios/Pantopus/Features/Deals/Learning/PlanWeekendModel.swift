//
//  PlanWeekendModel.swift
//  Pantopus
//
//  "Plan my weekend" while it is written (`docs/product/deal-agent/16-learning-screens.html`, 74): what they want to earn after costs, when
//  they can on the two days, and a helper's own terms. It suggests jobs and asks before each one; there is one plan for a weekend.
//

import Observation
import SwiftUI

extension HelperTerms: ItemGoalTerms {
    func shown(came _: HelperTerms?) -> HelperTerms {
        self
    }
}

@Observable
@MainActor
final class PlanWeekendModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String), full(String)
    }

    enum Row: Hashable {
        case saturday, sunday, categories, radius, buffer, most, trip

        /// As the server names what is wrong with it.
        var field: String {
            switch self {
            case .saturday, .sunday: "windows"
            case .categories: "categories"
            case .radius: "radius_miles"
            case .buffer: "buffer_minutes"
            case .most: "plan.most_jobs"
            case .trip: "trip_minutes"
            }
        }
    }

    /// The two days, as the server counts them.
    enum Day: Int, CaseIterable {
        case saturday = 6, sunday = 7

        var name: String {
            self == .saturday ? "Saturday" : "Sunday"
        }

        var row: Row {
            self == .saturday ? .saturday : .sunday
        }

        var usual: HelperTerms.Window {
            HelperTerms.Window(days: [rawValue], from: "09:00", to: self == .saturday ? "17:00" : "15:00")
        }
    }

    private(set) var stage = Stage.reading
    var terms: HelperTerms {
        didSet {
            guard terms != oldValue else { return }
            reader.edited()
            hasTried = false
        }
    }

    /// Dollars as typed.
    var target = "" {
        didSet { if target != oldValue { terms.plan?.targetCents = DealMoney.cents(typed: target) } }
    }

    var rate = "" {
        didSet { if rate != oldValue { terms.minNetCentsPerHour = DealMoney.cents(typed: rate) } }
    }

    var perMile = "" {
        didSet { if perMile != oldValue { terms.centsPerMile = DealMoney.cents(typed: perMile) ?? 0 } }
    }

    var open: Row?
    /// What is missing is said once they tried.
    private(set) var hasTried = false
    private(set) var stoppedAt: DealProblemPlace?
    private(set) var changedElsewhere: String?
    /// The plan they have already for an earlier weekend than the one this opened with.
    private(set) var planned: String?
    /// The Saturdays there are to choose from.
    private(set) var weekends: [String] = []
    let reader: ItemGoalReader<HelperTerms>
    @ObservationIgnored private var opened: HelperTerms?
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(api: APIClient = .shared) {
        self.api = api
        reader = ItemGoalReader(role: "helper", api: api)
        terms = .blank
        terms.plan = WeekendPlan()
    }

    /// A plan that is here already, opened for a change.
    init?(changing page: DealPageResponse, api: APIClient = .shared) {
        guard case let .helper(given)? = page.terms, given.plan != nil else { return nil }
        self.api = api
        reader = ItemGoalReader(role: "helper", api: api)
        terms = given
        reader.rule = (page.id, page.revision)
    }

    var isChange: Bool {
        reader.rule != nil
    }

    var isTouched: Bool {
        opened.map { $0 != terms } ?? false
    }

    /// What is on the screen, to be read back; nil while a number on it can't be right.
    var readBackKey: HelperTerms? {
        stage == .ready && wrong.isEmpty ? terms : nil
    }

    var isReadBack: Bool {
        wrong.isEmpty && reader.isRead(terms)
    }

    /// The clock at their home.
    var zone: TimeZone {
        terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    // MARK: Reading

    /// The usual values, from the server. A weekend that has its plan already isn't offered again: the next one is.
    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            try await fill(from: firstAnswer())
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
        }
    }

    private func firstAnswer(tries: Int = 0) async throws -> DealPreviewResponse<HelperTerms> {
        do {
            return try await reader.preview(terms)
        } catch {
            guard !isChange, tries < 4, let id = DealWords.existing(error) else { throw error }
            planned = planned ?? id
            // The first try left the weekend to the server: it is this one, or the next where its hours are over.
            terms.plan?.weekendOf = tries == 0
                ? Self.comingSaturday(in: zone)
                : terms.plan?.weekendOf.map { Self.saturday($0, weeksOn: 1) }
            return try await firstAnswer(tries: tries + 1)
        }
    }

    private func fill(from seen: DealPreviewResponse<HelperTerms>) {
        var given = seen.terms
        given.level = DealLevel.assist.rawValue
        target = DealMoney.typed(cents: given.plan?.targetCents)
        rate = DealMoney.typed(cents: given.minNetCentsPerHour)
        perMile = given.centsPerMile == 0 ? "" : DealMoney.typed(cents: given.centsPerMile)
        terms = given
        opened = given
        reader.begin(seen)
        weekends = given.plan?.weekendOf.map { first in (0..<4).map { Self.saturday(first, weeksOn: $0) } } ?? []
    }

    /// Changed or paused elsewhere: what it says now is read before anything is saved over it.
    private func readChanged(_ words: String) async {
        guard let id = reader.rule?.id else { return }
        stage = .reading
        guard let page: DealPageResponse = try? await api.request(DealEndpoints.page(id: id)),
              case let .helper(given)? = page.terms else {
            stage = .unread(DealWords.unread)
            return
        }
        reader.rule = (page.id, page.revision)
        reader.forget()
        terms = given
        await read()
        changedElsewhere = words
        stoppedAt = .changed(words, after: stoppedAt)
    }

    // MARK: What the rows say

    /// Said here at once: the server would only refuse these.
    private var wrong: [String: String] {
        var wrong: [String: String] = [:]
        let cents = terms.plan?.targetCents
        if !target.isEmpty, !(1000...1_000_000).contains(cents ?? 0) { wrong["plan.target_cents"] = "From $10 to $10,000." }
        if let rate = terms.minNetCentsPerHour, rate > 100_000 { wrong["min_net_cents_per_hour"] = "Check this amount." }
        if terms.centsPerMile > 1000 { wrong["cents_per_mile"] = "Up to $10 a mile." }
        if terms.windows.contains(where: { $0.from >= $0.to }) { wrong["windows"] = "A day has to end after it starts." }
        return wrong
    }

    /// What is missing waits for a try; a weekend that is over doesn't.
    func problem(_ field: String) -> String? {
        if let words = wrong[field] { return words }
        guard hasTried || field == "plan.weekend_of", reader.isRead(terms) || hasTried else { return nil }
        return reader.problem(field)
    }

    private static let rows = [
        "plan.target_cents", "plan.weekend_of", "windows", "categories", "radius_miles", "min_net_cents_per_hour", "buffer_minutes",
        "plan.most_jobs", "trip_minutes", "cents_per_mile"
    ]

    /// Said over the buttons: it has no row of its own.
    var otherProblems: [String] {
        guard hasTried else { return [] }
        return (reader.seen?.problems ?? []).filter { $0.field.map(Self.rows.contains) != true }.map(\.line)
    }

    /// No home to plan from: that comes first.
    var needsHome: Bool {
        reader.problem("radius_miles")?.hasPrefix("Add your home") == true
    }

    func window(_ day: Day) -> HelperTerms.Window? {
        terms.windows.first { $0.days.contains(day.rawValue) }
    }

    func windowText(_ day: Day) -> String {
        guard let window = window(day), let from = FindWorkModel.clock(window.from), let to = FindWorkModel.clock(window.to) else {
            return "Not this day"
        }
        return DealTimes.range(from, to)
    }

    /// Nil: not that day. The other day keeps its hours, also where one entry had both.
    func set(_ window: HelperTerms.Window?, on day: Day) {
        terms.windows = Day.allCases.compactMap { one in
            guard var kept = one == day ? window : self.window(one) else { return nil }
            kept.days = [one.rawValue]
            return kept
        }
    }

    func toggle(_ row: Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) { open = open == row ? nil : row }
    }

    func toggle(_ category: String) {
        if terms.categories.contains(category) {
            terms.categories.removeAll { $0 == category }
        } else if terms.categories.count < 8 {
            terms.categories.append(category)
        }
    }

    /// The Saturday it is about, "Jan 2–3".
    var weekendText: String {
        terms.plan?.weekendOf.map(Self.text(weekend:)) ?? "The next one"
    }

    /// "Jan 2–3", "Jan 31–Feb 1": as the server says it.
    static func text(weekend saturday: String) -> String {
        guard let first = days.date(from: saturday), let second = utc.date(byAdding: .day, value: 1, to: first) else { return saturday }
        let (start, end) = (said.string(from: first), said.string(from: second))
        let isOneMonth = utc.component(.month, from: first) == utc.component(.month, from: second)
        return "\(start)\u{2013}\(isOneMonth ? "\(utc.component(.day, from: second))" : end)"
    }

    static func saturday(_ day: String, weeksOn weeks: Int) -> String {
        guard let date = days.date(from: day), let later = utc.date(byAdding: .day, value: 7 * weeks, to: date) else { return day }
        return days.string(from: later)
    }

    /// The Saturday after this weekend, by the clock at their home.
    private static func comingSaturday(in zone: TimeZone) -> String {
        let calendar = DealTimes.calendar(zone)
        let weekday = calendar.component(.weekday, from: Date())
        // 1 is Sunday, 7 is Saturday.
        let ahead = weekday == 7 ? 7 : weekday == 1 ? 6 : 14 - weekday
        let saturday = calendar.date(byAdding: .day, value: ahead, to: Date()) ?? Date()
        let parts = calendar.dateComponents([.year, .month, .day], from: saturday)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// A day without an hour is the same everywhere.
    private static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }()

    private static let days = formatter("yyyy-MM-dd")
    private static let said = formatter("MMM d")

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = utc
        formatter.timeZone = utc.timeZone
        formatter.dateFormat = format
        return formatter
    }

    // MARK: Saving

    /// Turns on what was read, and nothing else. Its id, once the server said so.
    func save() async -> String? {
        hasTried = true
        guard isReadBack else { return nil }
        if reader.seen?.cardId == nil {
            stop()
            return nil
        }
        let id = await reader.start(terms)
        if id != nil { opened = terms } else if reader.isStale { await readChanged(reader.refusal ?? DealWords.unsure) }
        return id
    }

    /// The first row that keeps it from starting comes into sight.
    private func stop() {
        guard let row = Self.rows.first(where: { reader.problem($0) != nil }), let words = reader.problem(row) else { return }
        if row == "categories" { open = .categories }
        bringIntoSight("planWeekend.at.\(row)", words)
    }

    /// "Change preferences": the fields stand above what it may do.
    func showFields() {
        bringIntoSight("planWeekend.at.plan.target_cents", "How much do you want to earn?")
    }

    private func bringIntoSight(_ place: String, _ words: String) {
        stoppedAt = DealProblemPlace(id: place, words: words, tries: (stoppedAt?.tries ?? 0) + 1)
    }

    /// A kind of work that is taken for this plan alone, or from now on: it is ticked here, and the person sees it.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        if answer != .no, let kind = suggestion.id.split(separator: ":").last.map(String.init), !terms.categories.contains(kind) {
            toggle(kind)
        }
        readAnew()
    }

    /// The terms are as they were, and what is said about them isn't.
    func readAnew() {
        reader.forget()
        Task { await reader.readBack(terms) }
    }
}

@MainActor
extension DealPageResponse {
    /// "Jan 2–3", on the page of a weekend plan.
    var weekend: String? {
        guard case let .helper(terms)? = terms else { return nil }
        return terms.plan?.weekendOf.map { PlanWeekendModel.text(weekend: $0) }
    }
}
