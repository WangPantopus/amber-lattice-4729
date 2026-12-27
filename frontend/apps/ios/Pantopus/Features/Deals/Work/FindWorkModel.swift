//
//  FindWorkModel.swift
//  Pantopus
//
//  "Find work for me" (`docs/product/deal-agent/02-pilot-contract.md`, section 9): which jobs fit, when the helper is
//  free, and what a job has to pay after travel. The server reads the terms back; only confirming them starts the search.
//  The minimum and the travel numbers are the helper's alone.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class FindWorkModel: Identifiable {
    typealias Seen = DealPreviewResponse<HelperTerms>

    enum Stage: Equatable {
        /// `full`: something has to be stopped before anything can be set up.
        case reading, ready, unread(String), full(String)
    }

    enum Row: Hashable {
        case categories, radius, trip, buffer, covers, setup, perDay
    }

    var stage = Stage.reading
    var terms = HelperTerms() {
        didSet {
            guard terms != oldValue else { return }
            refusal = nil
            existing = nil
            if terms.categories != oldValue.categories { problems["categories"] = nil }
            if terms.windows != oldValue.windows { problems["windows"] = nil }
            if terms.until != oldValue.until { problems["until"] = nil }
            if terms.covers != oldValue.covers { problems["covers"] = nil }
        }
    }

    /// "35", as typed.
    var rate = "" {
        didSet { if rate != oldValue { terms.minNetCentsPerHour = DealMoney.cents(typed: rate) } }
    }

    /// "Negotiate for me": the first offer and the last one by the hour, as typed.
    var target = "" {
        didSet {
            guard target != oldValue else { return }
            terms.targetCentsPerHour = DealMoney.cents(typed: target)
            problems["target_cents_per_hour"] = nil
        }
    }

    var last = "" {
        didSet {
            guard last != oldValue else { return }
            terms.lastCentsPerHour = DealMoney.cents(typed: last)
            problems["last_cents_per_hour"] = nil
        }
    }

    /// The ways to be helped that there are, what can be ticked for the chosen kinds of work, and what Pantopus may do with
    /// the terms that were read last.
    var levels: [DealLevelChoice] = []
    /// How many jobs "Handle everything" can be given.
    var mostJobs = 5
    /// It says yes for them only once they can be paid.
    var needsPayouts = false
    var coversOptions: [DealCoversDTO] = []
    var permission: DealPermission?
    var readTerms: Asked?
    /// "Repeat this", off at first.
    var repeating = RepeatDraft() {
        didSet {
            guard repeating != oldValue else { return }
            refusal = nil
            problems = problems.filter { !$0.key.hasPrefix("repeat.") }
            if repeating.isOn { leaveHandling() }
        }
    }

    /// What a remembered preference filled in here, and one that could be remembered.
    var uses: [LearningUse] = []
    var suggestion: LearningSuggestion?

    /// What is read back before it can start.
    struct Asked: Equatable {
        let terms: HelperTerms
        let repeats: RepeatTerms?
    }

    @ObservationIgnored var found: [Seen.Problem] = []
    @ObservationIgnored var cardId: String?

    var perMile = "" {
        didSet { if perMile != oldValue { terms.centsPerMile = min(DealMoney.cents(typed: perMile) ?? 0, 1000) } }
    }

    /// "Use my estimates": off, travel isn't counted.
    var usesEstimates = true {
        didSet {
            guard usesEstimates != oldValue else { return }
            refusal = nil
            if usesEstimates, terms.tripMinutes == 0, terms.centsPerMile == 0 { terms.tripMinutes = 30 }
            if open == .trip { open = nil }
        }
    }

    var open: Row?
    /// The kinds of work, how far and when, under the goal's own line.
    var isGoalOpen = false
    /// "Adjust negotiation preferences".
    var isAdjusting = false
    var problems: [String: String] = [:]
    /// The first row that keeps the search from starting, once it was tried.
    var stoppedAt: DealProblemPlace?
    var refusal: String?
    /// This search was changed or paused elsewhere, and what stands here now was read after that.
    var changedElsewhere: String?
    /// The search they have already with the same terms.
    private(set) var existing: String?
    var isSaving = false
    let ruleId: String?
    @ObservationIgnored private var revision: Int?
    @ObservationIgnored private var asked: HelperTerms?
    @ObservationIgnored private var said: [String]?
    @ObservationIgnored private var opened: HelperTerms?
    @ObservationIgnored private var openedRepeating = RepeatDraft()
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    /// `ruleId`: the search being changed.
    init(ruleId: String? = nil, api: APIClient = .shared) {
        self.ruleId = ruleId
        self.api = api
    }

    /// A search that is here already, opened for a change.
    init(changing page: DealPageResponse, api: APIClient = .shared) {
        ruleId = page.id
        revision = page.revision
        self.api = api
        if let clock = RepeatDraft(page: page) { repeating = clock }
        if case let .helper(terms)? = page.terms {
            fill(terms)
            stage = .ready
        }
    }

    /// "Repeat this" after a job that went well: its kind of work, and nothing else of it. It starts nothing.
    init(again start: LearningAgain.Repeat, api: APIClient = .shared) {
        ruleId = nil
        self.api = api
        asked = start.read(HelperTerms.self)
        repeating = RepeatDraft(start.clock.read(RepeatTerms.self) ?? RepeatTerms())
    }

    /// What a request in words was understood as, for "Adjust preferences" on its card.
    init(asked terms: HelperTerms, said: [String], api: APIClient = .shared) {
        ruleId = nil
        self.api = api
        (asked, self.said) = (terms, said)
    }

    var isChange: Bool {
        ruleId != nil
    }

    var isTouched: Bool {
        guard let opened else { return false }
        return shown(opened) != chosen || repeating != openedRepeating
    }

    /// The terms as they are sent.
    var chosen: HelperTerms {
        shown(terms)
    }

    /// Only what stands on the sheet: a row that isn't there can't be wrong. Without the levels on the page, what was read goes back
    /// as it came. What they do and bring always goes along: the third level needs it too.
    private func shown(_ terms: HelperTerms) -> HelperTerms {
        var chosen = terms
        if Self.level(of: terms) == .handle, chosen.targetCentsPerHour == nil {
            // "Handle everything" has the last offer beside a first one only.
            chosen.lastCentsPerHour = nil
        }
        if Self.level(of: terms) == .assist {
            let came = levels.count > 1 ? nil : opened.flatMap { Self.level(of: $0) == .assist ? $0 : nil }
            chosen.targetCentsPerHour = came?.targetCentsPerHour
            chosen.lastCentsPerHour = came?.lastCentsPerHour
        }
        if !usesEstimates {
            chosen.tripMinutes = 0
            chosen.centsPerMile = 0
        }
        // Only what the chosen kinds of work can include.
        if !coversOptions.isEmpty { chosen.covers = covering }
        return chosen
    }

    private func fill(_ given: HelperTerms) {
        terms = given
        rate = DealMoney.typed(cents: given.minNetCentsPerHour)
        target = DealMoney.typed(cents: given.targetCentsPerHour)
        last = DealMoney.typed(cents: given.lastCentsPerHour)
        perMile = given.centsPerMile == 0 ? "" : DealMoney.typed(cents: given.centsPerMile)
        usesEstimates = !isChange || given.tripMinutes > 0 || given.centsPerMile > 0
        problems = [:]
        opened = terms
        openedRepeating = repeating
    }

    /// The usual values, from the server; what is still missing is said once they try.
    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            if let ruleId {
                let page: DealPageResponse = try await api.request(DealEndpoints.page(id: ruleId))
                revision = page.revision
                if let clock = RepeatDraft(page: page) { repeating = clock }
                if case let .helper(given)? = page.terms { fill(given) }
            } else {
                let seen = try await preview(asked ?? .blank)
                fill(seen.terms)
                choices(in: seen)
                // No home to search from is worth saying at once; nothing chosen yet isn't.
                problems["radius_miles"] = seen.problems?.first { $0.field == "radius_miles" }?.line
                isGoalOpen = terms.categories.isEmpty
            }
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealAgentFlags.shared.recheck() }
            stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
        }
    }

    // MARK: What the rows say

    /// The clock at their home, where the server knows it.
    var zone: TimeZone {
        terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    var categoriesText: String {
        terms.categories.isEmpty ? "Choose" : terms.categories.joined(separator: " · ")
    }

    var radiusText: String {
        Self.miles(terms.radiusMiles)
    }

    static func miles(_ count: Int) -> String {
        "\(count) \(count == 1 ? "mile" : "miles")"
    }

    var windowsText: String {
        terms.windows.isEmpty ? "Choose" : terms.windows.map(Self.text).joined(separator: "; ")
    }

    // MARK: Saving

    /// Reads the terms back and starts the search with them. Its id, once the server said so.
    func save() async -> String? {
        guard !isSaving else { return nil }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return nil
        }
        isSaving = true
        refusal = nil
        changedElsewhere = nil
        problems = [:]
        defer { isSaving = false }
        do {
            // What was read under "What you allow" is what is turned on.
            // Payouts are set up elsewhere, so that is asked anew.
            if isReadBack, !needsPayouts, !found.isEmpty, !found.contains(where: { $0.code == "ADULT_CONFIRM_NEEDED" }) {
                stop(at: found)
                return nil
            }
            if isReadBack, let cardId {
                let saved: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: cardId))
                opened = chosen
                return saved.rule.id
            }
            var seen = try await preview(chosen)
            if seen.needsAdultAnswer {
                let line = seen.problems?.first { $0.code != nil }?.line
                if try await GigAdultAsk.confirm(line, api: api) { seen = try await preview(chosen) }
            }
            guard let card = seen.cardId else {
                stop(at: seen.problems ?? [])
                return nil
            }
            let saved: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: card))
            opened = chosen
            return saved.rule.id
        } catch {
            refusal = DealWords.words(for: error)
            // Too old, or changed since: it is read back once more, and the reason stays.
            if ["CARD_EXPIRED", "TERMS_CHANGED"].contains(DealWords.code(of: error)) {
                let words = refusal
                forgetReading()
                isSaving = false
                await readBack()
                refusal = words
            }
            if case let APIError.clientError(_, body) = error, DealWords.code(of: error) == "DEAL_EXISTS" {
                existing = DealWords.ruleId(in: body)
            }
            if DealWords.code(of: error) == "DEAL_CHANGED" {
                refusal = nil
                await readChanged(DealWords.words(for: error))
            }
            return nil
        }
    }

    func preview(_ terms: HelperTerms) async throws -> DealPreviewResponse<HelperTerms> {
        try await api.request(DealEndpoints.preview(DealPreviewBody(
            role: "helper",
            subject: nil,
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: ruleId,
            revision: revision,
            said: said,
            repeats: repeating.terms()
        )))
    }

    /// What has a row to say it at, from the top down. Anything else is said over the buttons.
    private static let rows = [
        "categories", "radius_miles", "windows", "until", "min_net_cents_per_hour", "auto", "target_cents_per_hour",
        "last_cents_per_hour", "covers", "trip_minutes"
    ]

    /// It can't start like this: the rows say why, and the first of them comes into sight.
    private func stop(at found: [Seen.Problem]) {
        show(found)
        let ofRepeating = problems.keys.filter { $0.hasPrefix("repeat.") }.sorted()
        guard let row = (Self.rows + ofRepeating).first(where: { problems[$0] != nil }), let words = problems[row] else { return }
        if ["categories", "radius_miles", "windows", "until"].contains(row) { isGoalOpen = true }
        let isInside = ["last_cents_per_hour", "trip_minutes"].contains(row) || row == "target_cents_per_hour" && level == .handle
        if isInside { isAdjusting = true }
        let place = row.hasPrefix("repeat.") ? RepeatFields.place : "findWork.at.\(row)"
        stoppedAt = DealProblemPlace(id: place, words: words, tries: (stoppedAt?.tries ?? 0) + 1)
    }

    func show(_ found: [DealPreviewResponse<HelperTerms>.Problem]) {
        for problem in found {
            // It has its own way out, which stands over the buttons.
            if problem.code == "payout_onboarding_required" {
                needsPayouts = true
                refusal = problem.line
                continue
            }
            if problem.code == "NOT_VERIFIED" {
                // The way to it stands among the levels, in the place of the choice.
                refusal = problem.line
                continue
            }
            if let field = problem.field, Self.rows.contains(field) || field.hasPrefix("repeat.") {
                problems[field] = problem.line
            } else {
                refusal = problem.line
            }
        }
        if problems["categories"] != nil { open = .categories } else if problems["covers"] != nil { open = .covers }
    }
}

/// Hours as they are said and picked.
extension FindWorkModel {
    /// "Sat–Sun · 9–5", "Mon, Wed · 6–9 PM": as the server says them.
    static func text(_ window: HelperTerms.Window) -> String {
        let names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        let days = window.days.sorted().filter { (1...7).contains($0) }
        let isRun = days.count > 1 && zip(days, days.dropFirst()).allSatisfy { $1 == $0 + 1 }
        let said: String = if days.count == 7 {
            "Every day"
        } else if isRun, let first = days.first, let last = days.last {
            "\(names[first - 1])\u{2013}\(names[last - 1])"
        } else {
            days.map { names[$0 - 1] }.joined(separator: ", ")
        }
        guard let from = clock(window.from), let to = clock(window.to) else { return said }
        let calendar = Calendar.current
        let (a, b) = (calendar.component(.hour, from: from), calendar.component(.hour, from: to))
        let isWhole = calendar.component(.minute, from: from) == 0 && calendar.component(.minute, from: to) == 0
        // "9–5" is how a working day is said.
        if isWhole, (6..<12).contains(a), (13...18).contains(b) { return "\(said) · \(a)\u{2013}\(b - 12)" }
        return "\(said) · \(DealTimes.range(from, to))"
    }

    /// A clock time today, for a picker.
    static func clock(_ text: String) -> Date? {
        let parts = text.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return nil }
        return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: Date())
    }

    static func text(clock date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }

    func toggle(_ category: String) {
        if terms.categories.contains(category) {
            terms.categories.removeAll { $0 == category }
        } else if terms.categories.count < 8 {
            terms.categories.append(category)
        }
    }
}
