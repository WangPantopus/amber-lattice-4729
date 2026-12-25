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
        case reading, ready, unread(String)
    }

    enum Row: Hashable {
        case categories, radius, trip, buffer, covers, setup, perDay
    }

    private(set) var stage = Stage.reading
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
    private(set) var levels: [DealLevelChoice] = []
    private(set) var coversOptions: [DealCoversDTO] = []
    private(set) var permission: DealPermission?
    private(set) var readTerms: HelperTerms?
    @ObservationIgnored private var found: [Seen.Problem] = []
    @ObservationIgnored private var cardId: String?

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
    private(set) var problems: [String: String] = [:]
    private(set) var refusal: String?
    /// The search they have already with the same terms.
    private(set) var existing: String?
    private(set) var isSaving = false
    let ruleId: String?
    @ObservationIgnored private var revision: Int?
    @ObservationIgnored private var opened: HelperTerms?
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
        if case let .helper(terms)? = page.terms {
            fill(terms)
            stage = .ready
        }
    }

    var isChange: Bool {
        ruleId != nil
    }

    var isTouched: Bool {
        opened != nil && chosen != opened
    }

    /// The terms as they are sent.
    private var chosen: HelperTerms {
        var chosen = terms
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
    }

    /// The usual values, from the server; what is still missing is said once they try.
    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            if let ruleId {
                let page: DealPageResponse = try await api.request(DealEndpoints.page(id: ruleId))
                revision = page.revision
                if case let .helper(given)? = page.terms { fill(given) }
            } else {
                let seen = try await preview(HelperTerms())
                fill(seen.terms)
                choices(in: seen)
                // No home to search from is worth saying at once; nothing chosen yet isn't.
                problems["radius_miles"] = seen.problems?.first { $0.field == "radius_miles" }?.line
            }
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealAgentFlags.shared.recheck() }
            stage = .unread(DealWords.reading(error))
        }
    }

    // MARK: Negotiate for me

    var level: DealLevel {
        get { terms.level.flatMap(DealLevel.init(rawValue:)) ?? .assist }
        set {
            terms.level = newValue.rawValue
            problems = [:]
        }
    }

    private func choices(in seen: Seen) {
        levels = DealLevelChoice.from(seen.levels).filter(\.isOffered)
        coversOptions = seen.coversOptions ?? []
    }

    /// What is ticked, of what can be.
    private var covering: [String] {
        coversOptions.flatMap(\.items).map(\.key).filter(terms.covers.contains)
    }

    var coversText: String {
        let count = covering.count
        return count == 0 ? "Choose" : "\(DealWords.capital(DealWords.number(count))) \(count == 1 ? "thing" : "things")"
    }

    func toggle(covering key: String) {
        if terms.covers.contains(key) { terms.covers.removeAll { $0 == key } } else { terms.covers.append(key) }
    }

    /// What is on the screen, to be read back: with other terms Pantopus may do other things. A search that only finds jobs is
    /// read when it is opened for a change, for the ways there are.
    var readBackKey: HelperTerms? {
        stage == .ready && (level == .negotiate || levels.isEmpty) ? chosen : nil
    }

    var isReadBack: Bool {
        readTerms != nil && readTerms == readBackKey
    }

    /// A moment after the last change.
    func readBack() async {
        guard let key = readBackKey, key != readTerms, !isSaving else { return }
        if permission != nil { try? await Task.sleep(for: .milliseconds(700)) }
        guard !Task.isCancelled else { return }
        do {
            let seen = try await preview(key)
            guard !Task.isCancelled else { return }
            choices(in: seen)
            permission = DealPermission(seen)
            found = seen.problems ?? []
            cardId = seen.cardId
            // The choices that came with it may be the first ones there are.
            readTerms = readBackKey
            // What isn't said yet is asked for once they try.
            for problem in found where problem.field == "last_cents_per_hour" || (problem.field == "target_cents_per_hour" && !target.isEmpty) {
                show([problem])
            }
        } catch {
            guard !Task.isCancelled else { return }
            (permission, readTerms, cardId) = (nil, nil, nil)
            // "Pantopus can handle 5 at a time. Stop one first."
            if level == .negotiate || DealWords.code(of: error) != nil {
                refusal = DealWords.refused(error) == nil ? DealWords.unread : DealWords.words(for: error)
            }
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

    /// "I'll find matches until Jan 8. You choose which bids to send."
    var endsText: String {
        guard let until = DealTimes.date(terms.until) else { return "I\u{2019}ll find matches. You choose which bids to send." }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = "MMM d"
        return "I\u{2019}ll find matches until \(formatter.string(from: until)). You choose which bids to send."
    }

    func toggle(_ category: String) {
        if terms.categories.contains(category) {
            terms.categories.removeAll { $0 == category }
        } else if terms.categories.count < 8 {
            terms.categories.append(category)
        }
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
        problems = [:]
        defer { isSaving = false }
        do {
            // What was read under "What I may do" is what is turned on.
            if level == .negotiate, isReadBack, !found.isEmpty, !found.contains(where: { $0.code == "ADULT_CONFIRM_NEEDED" }) {
                show(found)
                return nil
            }
            if level == .negotiate, isReadBack, let cardId {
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
                show(seen.problems ?? [])
                return nil
            }
            let saved: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: card))
            opened = chosen
            return saved.rule.id
        } catch {
            refusal = DealWords.words(for: error)
            if ["CARD_EXPIRED", "TERMS_CHANGED"].contains(DealWords.code(of: error)) { (permission, readTerms, cardId) = (nil, nil, nil) }
            if case let APIError.clientError(_, body) = error, DealWords.code(of: error) == "DEAL_EXISTS" {
                existing = Self.ruleId(in: body)
            }
            // Another device changed it meanwhile: what it says now is read before anything is saved over it.
            if DealWords.code(of: error) == "DEAL_CHANGED" {
                let words = refusal
                stage = .reading
                await read()
                refusal = words
            }
            return nil
        }
    }

    private func preview(_ terms: HelperTerms) async throws -> DealPreviewResponse<HelperTerms> {
        try await api.request(DealEndpoints.preview(DealPreviewBody(
            role: "helper",
            subject: nil,
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: ruleId,
            revision: revision
        )))
    }

    private func show(_ found: [DealPreviewResponse<HelperTerms>.Problem]) {
        for problem in found {
            if let field = problem.field { problems[field] = problem.line } else { refusal = problem.line }
        }
        if problems["categories"] != nil { open = .categories } else if problems["covers"] != nil { open = .covers }
    }

    private static func ruleId(in body: String?) -> String? {
        guard let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["rule_id"] as? String
    }
}
