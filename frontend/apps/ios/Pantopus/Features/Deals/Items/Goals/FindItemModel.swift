//
//  FindItemModel.swift
//  Pantopus
//
//  "Find it for me" (`docs/product/deal-agent/07-items-contract.md`, section 7): what somebody looks for, what it must have, and what it
//  may cost. The server says back what it understood, the kind first; only confirming that starts the search.
//

import Observation
import SwiftUI

/// Where a search begins: words from the Marketplace, or a saved search. The words are handed over here, never in an address.
public struct FindItemStart: Hashable, Sendable {
    var query: String?
    var category: String?
    /// "Let Pantopus handle it" on its row in Saved.
    var savedSearchId: String?
}

@Observable
@MainActor
final class FindItemModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String), full(String)
        /// They have this search already: that one is what they mean.
        case exists(String)
    }

    enum Row: Hashable {
        case kind, must, by, until, radius, perDay
    }

    private(set) var stage = Stage.reading
    var terms: BuyerTerms {
        didSet {
            guard terms != oldValue else { return }
            reader.edited()
            hasTried = false
        }
    }

    /// Dollars as they are typed.
    var limit = "" {
        didSet { if limit != oldValue { say { $0.limitCents = DealMoney.cents(typed: limit) } } }
    }

    var target = "" {
        didSet { if target != oldValue { terms.targetCents = DealMoney.cents(typed: target) } }
    }

    var last = "" {
        didSet { if last != oldValue { terms.lastCents = DealMoney.cents(typed: last) } }
    }

    var sameDay = "" {
        didSet { if sameDay != oldValue { terms.sameDayCents = DealMoney.cents(typed: sameDay) } }
    }

    /// Yes or no by the fact's key; numbers and sides as they are typed ("size.wide").
    var must: [String: String] = [:] {
        didSet { if must != oldValue { terms.must = musts() } }
    }

    var open: Row?
    private(set) var hasTried = false
    private(set) var stoppedAt: DealProblemPlace?
    private(set) var list: ItemFactList?
    private(set) var changedElsewhere: String?
    /// "Save search only": what came of it.
    private(set) var savedAlert: String?
    private(set) var isSavingAlert = false
    let reader: ItemGoalReader<BuyerTerms>
    let start: FindItemStart
    @ObservationIgnored private var opened: BuyerTerms?
    @ObservationIgnored private var listKey: String?
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(start: FindItemStart = FindItemStart(), api: APIClient = .shared) {
        self.start = start
        self.api = api
        terms = BuyerTerms(query: start.query, category: start.category, savedSearchId: start.savedSearchId)
        reader = ItemGoalReader(role: "buyer", api: api)
    }

    /// A search that runs already, opened for a change.
    init(changing page: DealPageResponse, api: APIClient = .shared) {
        start = FindItemStart()
        self.api = api
        reader = ItemGoalReader(role: "buyer", api: api)
        reader.rule = (page.id, page.revision)
        if case let .buyer(given)? = page.terms { terms = given } else { terms = BuyerTerms() }
    }

    var isChange: Bool {
        reader.rule != nil
    }

    var isTouched: Bool {
        opened != nil && terms != opened
    }

    var level: DealLevel {
        get { DealLevel(rawValue: terms.level) ?? .assist }
        set { terms.level = newValue.rawValue }
    }

    var levels: [DealLevelChoice] {
        DealLevelChoice.from(reader.seen?.levels).filter { $0.isOffered || $0.id == level }
    }

    // MARK: Reading

    /// What the server fills in: its usual values, a saved search's own words, or what runs now. It gives no permission.
    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            let seen = try await reader.preview(terms)
            fill(seen.terms)
            reader.begin(seen)
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await ItemDealsFlags.shared.recheck() }
            if DealWords.code(of: error) == "DEAL_EXISTS", case let APIError.clientError(_, body) = error, let id = DealWords.ruleId(in: body) {
                stage = .exists(id)
            } else {
                stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
            }
        }
    }

    private func fill(_ given: BuyerTerms) {
        var given = given
        // Until someone picks one, the server's own end moves with what they choose.
        if !isChange { given.until = nil }
        if !isChange, start.savedSearchId == nil || given.kind == nil { given.kind = terms.kind }
        limit = DealMoney.typed(cents: given.limitCents)
        target = DealMoney.typed(cents: given.targetCents)
        last = DealMoney.typed(cents: given.lastCents)
        sameDay = DealMoney.typed(cents: given.sameDayCents)
        must = Self.typed(given.must)
        given.saysLimit = true
        terms = given
        opened = given
    }

    private func say(_ change: (inout BuyerTerms) -> Void) {
        var next = terms
        change(&next)
        next.saysLimit = true
        terms = next
    }

    /// Changed or paused elsewhere: what it says now is read before anything is saved over it.
    func readChanged(_ words: String) async {
        guard let id = reader.rule?.id else { return }
        stage = .reading
        guard let page: DealPageResponse = try? await api.request(DealEndpoints.page(id: id)), case let .buyer(given)? = page.terms else {
            stage = .unread(DealWords.unread)
            return
        }
        reader.rule = (page.id, page.revision)
        reader.edited()
        terms = given
        await read()
        changedElsewhere = words
        stoppedAt = .changed(words, after: stoppedAt)
    }

    // MARK: What it is

    /// What the server understood last: the musts are that kind's.
    var kind: String? {
        terms.kind ?? reader.seen?.terms.kind
    }

    var category: String? {
        terms.category ?? reader.seen?.terms.category
    }

    var kindText: String {
        list?.kinds.first { $0.kind == kind }?.label ?? category.flatMap(ListingCategory.init(rawValue:))?.label ?? "Any"
    }

    var facts: [ItemFactList.Fact] {
        guard let list, list.kind == kind else { return [] }
        return list.facts.filter { ["yes_no", "count", "size"].contains($0.type) }
    }

    /// The category and kind whose list is needed.
    var neededList: String? {
        category.map { "\($0)|\(kind ?? "")" }
    }

    func readList() async {
        guard let key = neededList, key != listKey, let category else { return }
        guard let fresh: ItemFactList = try? await api.request(ListingItemEndpoints.facts(category: category, kind: kind, words: "")) else { return }
        guard !Task.isCancelled else { return }
        (list, listKey) = (fresh, key)
        // What was said about another kind isn't sent.
        terms.must = musts()
    }

    func choose(category: String?) {
        var next = terms
        (next.category, next.kind) = (category, nil)
        terms = next
    }

    func choose(kind: String?) {
        var next = terms
        (next.kind, next.category) = (kind, category)
        terms = next
    }

    // MARK: What it must have

    private static func typed(_ musts: [ItemMust]) -> [String: String] {
        var typed: [String: String] = [:]
        for must in musts {
            if let value = must.value { typed[must.key] = value }
            if let min = must.min { typed[must.key] = "\(min)" }
            guard let max = must.max else { continue }
            for (side, value) in zip(ListingItemModel.Side.allCases, [max.wide, max.deep, max.tall]) {
                if let value { typed["\(must.key).\(side.rawValue)"] = value.formatted(.number.grouping(.never)) }
            }
        }
        return typed
    }

    private func musts() -> [ItemMust] {
        guard !facts.isEmpty else { return terms.must }
        return facts.compactMap { fact in
            switch fact.type {
            case "yes_no":
                return must[fact.key].flatMap { $0.isEmpty ? nil : ItemMust(key: fact.key, value: $0) }
            case "count":
                return must[fact.key].flatMap(Int.init).map { ItemMust(key: fact.key, min: $0) }
            default:
                let sides = ListingItemModel.Side.allCases.map { must["\(fact.key).\($0.rawValue)"].flatMap(Double.init) }
                guard sides.contains(where: { $0 != nil }) else { return nil }
                return ItemMust(key: fact.key, max: .init(wide: sides[0], deep: sides[1], tall: sides[2]))
            }
        }
    }

    var mustText: String {
        guard !terms.must.isEmpty else { return "Nothing in particular" }
        if reader.isRead(terms), let said = reader.seen?.summary.first(where: { $0.label == "Must have" })?.value { return said }
        return "\(DealWords.capital(DealWords.number(terms.must.count))) \(terms.must.count == 1 ? "thing" : "things")"
    }

    // MARK: Times

    /// The clock at their home, where the server knows it.
    var zone: TimeZone {
        reader.seen?.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    /// Theirs, or the server's own.
    var until: Date? {
        DealTimes.date(terms.until ?? reader.seen?.terms.until)
    }

    // MARK: Starting

    /// Which row a problem stands at. What is missing is said once they tried; what can't be, at once.
    func problem(_ field: String) -> String? {
        guard let line = reader.problem(field) else { return nil }
        if field == "query" { return hasTried ? line : nil }
        if field == "target_cents" { return hasTried || !target.isEmpty ? line : nil }
        return line
    }

    static let rows = ["query", "must", "by", "radius_miles", "limit_cents", "until", "target_cents", "last_cents", "same_day_cents"]

    /// Said over the buttons: it has no row of its own.
    var otherProblems: [String] {
        (reader.seen?.problems ?? []).filter { problem in problem.field.map(Self.rows.contains) != true }.map(\.line)
    }

    /// No home to search from: that comes first.
    var needsHome: Bool {
        reader.problem("radius_miles")?.hasPrefix("Add your home") == true
    }

    func save() async -> String? {
        hasTried = true
        guard reader.isRead(terms) else { return nil }
        if reader.seen?.cardId == nil {
            stop()
            return nil
        }
        let id = await reader.start(terms)
        if id != nil { opened = terms } else if reader.isStale { await readChanged(reader.refusal ?? DealWords.unsure) }
        return id
    }

    private func stop() {
        guard let row = Self.rows.first(where: { reader.problem($0) != nil }), let words = reader.problem(row) else { return }
        if row == "must" { open = .must }
        stoppedAt = DealProblemPlace(id: "findItem.at.\(row)", words: words, tries: (stoppedAt?.tries ?? 0) + 1)
    }

    /// Only an alert, as it is today: around where they look, with the words, the kind of thing and the price.
    func saveOnly() async -> String? {
        if start.savedSearchId != nil { return "It stays an alert. I do nothing else with it." }
        savedAlert = nil
        let words = (terms.query ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty || category != nil else {
            savedAlert = "Say what you\u{2019}re looking for."
            return nil
        }
        isSavingAlert = true
        defer { isSavingAlert = false }
        guard let place: SetViewingLocationResponse = try? await api.request(ViewingLocationEndpoints.resolve()) else {
            savedAlert = "Couldn\u{2019}t save this search. Try again."
            return nil
        }
        guard let area = place.viewingLocation.map({ SearchArea(latitude: $0.latitude, longitude: $0.longitude, name: nil) }) else {
            savedAlert = "Choose where you look first, in the Marketplace."
            return nil
        }
        var filters = ItemSearchFilters()
        filters.category = category
        filters.maxPrice = terms.limitCents.map { Double($0) / 100 }
        let searches = SavedItemSearches(api: api)
        let miles = Double(terms.radiusMiles ?? 10)
        guard await searches.save(ItemSearch(words: words, filters: filters), around: area, miles: miles, tells: true) else {
            savedAlert = searches.problem ?? "Couldn\u{2019}t save this search. Try again."
            return nil
        }
        return "Search saved. We\u{2019}ll tell you when a match is posted."
    }
}
