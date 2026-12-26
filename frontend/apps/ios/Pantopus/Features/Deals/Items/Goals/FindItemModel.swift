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
    /// The same on a quiet heads-up's own page.
    var watchId: String?

    /// It stands already, and stays as it is where this isn't turned on.
    var isKept: Bool {
        savedSearchId != nil || watchId != nil
    }

    var from: String {
        watchId == nil ? "From your saved search." : "From your quiet heads-up."
    }

    var stays: String {
        watchId == nil ? "It stays an alert. I do nothing else with it." : "It stays a quiet heads-up. I do nothing else with it."
    }

    var staysAsIs: String {
        watchId == nil ? "Then it stays the alert it is." : "Then it stays the quiet heads-up it is."
    }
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

    var worthDelivery = "" {
        didSet { if worthDelivery != oldValue { terms.worthDeliveryCents = DealMoney.cents(typed: worthDelivery) } }
    }

    var worthToday = "" {
        didSet { if worthToday != oldValue { terms.worthTodayCents = DealMoney.cents(typed: worthToday) } }
    }

    /// "Repeat this", off at first.
    var repeating = RepeatDraft() {
        didSet { if repeating != oldValue { reader.repeats = repeating.terms() } }
    }

    /// Somebody at home looks for the same thing: the step that asks about it, and that it was answered.
    var asking: DealHousehold.Existing?
    var keepsSeparate = false
    var open: Row?
    /// What it is, by when and how far, under the goal's own line.
    var isGoalOpen: Bool
    /// "Adjust negotiation preferences".
    var isAdjusting = false
    /// A first offer the server suggested, while it stands as it came.
    private var filledTarget: Int?
    private(set) var targetPlace: DealTargetPlace?
    private(set) var hasTried = false
    private(set) var stoppedAt: DealProblemPlace?
    private(set) var list: ItemFactList?
    private(set) var changedElsewhere: String?
    /// "Save search only": what came of it.
    private(set) var savedAlert: String?
    private(set) var isSavingAlert = false
    let reader: ItemGoalReader<BuyerTerms>
    let start: FindItemStart
    /// It opened with what a request in words was understood as.
    @ObservationIgnored private var isAsked = false
    @ObservationIgnored private var opened: BuyerTerms? {
        didSet { reader.came = opened }
    }

    /// Without a change "Repeat this" stands as it was opened.
    @ObservationIgnored private var openedRepeating = RepeatDraft()
    @ObservationIgnored private var listKey: String?
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(start: FindItemStart = FindItemStart(), api: APIClient = .shared) {
        self.start = start
        self.api = api
        isGoalOpen = (start.query ?? "").isEmpty && start.category == nil && !start.isKept
        terms = BuyerTerms(query: start.query, category: start.category, savedSearchId: start.savedSearchId, watchId: start.watchId)
        reader = ItemGoalReader(role: "buyer", api: api)
    }

    /// What a request in words was understood as, for "Adjust preferences" on its card.
    init(asked terms: BuyerTerms, said: [String], api: APIClient = .shared) {
        start = FindItemStart()
        self.api = api
        isGoalOpen = false
        self.terms = terms
        reader = ItemGoalReader(role: "buyer", api: api)
        reader.said = said
        isAsked = true
    }

    /// A search that runs already, opened for a change.
    init(changing page: DealPageResponse, api: APIClient = .shared) {
        start = FindItemStart()
        self.api = api
        isGoalOpen = false
        reader = ItemGoalReader(role: "buyer", api: api)
        reader.rule = (page.id, page.revision)
        if case let .buyer(given)? = page.terms { terms = given } else { terms = BuyerTerms() }
        if let clock = page.repeats?.clock {
            repeating = RepeatDraft(clock)
            reader.repeats = repeating.terms()
        }
    }

    /// "Repeat this" after something went well: what kind of thing it was, and nothing else of it. It starts nothing.
    init(again start: LearningAgain.Repeat, api: APIClient = .shared) {
        self.start = FindItemStart()
        self.api = api
        isGoalOpen = false
        terms = BuyerTerms()
        reader = ItemGoalReader(role: "buyer", api: api)
        terms = start.read(BuyerTerms.self) ?? terms
        repeating = RepeatDraft(start.clock.read(RepeatTerms.self) ?? RepeatTerms(every: .month))
        reader.repeats = repeating.terms()
    }

    var isChange: Bool {
        reader.rule != nil
    }

    var isTouched: Bool {
        guard let opened else { return false }
        return reader.shown(opened) != reader.shown(terms) || repeating != openedRepeating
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
            if let id = DealWords.existing(error) {
                stage = .exists(id)
            } else {
                stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
            }
        }
    }

    private func fill(_ given: BuyerTerms) {
        var given = given
        // Until someone picks one, the server's own end moves with what they choose.
        if !isChange, !isAsked { given.until = nil }
        if !isChange, !start.isKept || given.kind == nil { given.kind = terms.kind }
        // The level decides whether sellers are asked, until the switch is moved.
        if !isChange { given.ask = nil }
        limit = DealMoney.typed(cents: given.limitCents)
        target = DealMoney.typed(cents: given.targetCents)
        last = DealMoney.typed(cents: given.lastCents)
        sameDay = DealMoney.typed(cents: given.sameDayCents)
        worthDelivery = DealMoney.typed(cents: given.worthDeliveryCents)
        worthToday = DealMoney.typed(cents: given.worthTodayCents)
        must = Self.typed(given.must)
        given.saysLimit = true
        terms = given
        opened = given
        openedRepeating = repeating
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
        if let clock = page.repeats?.clock { repeating = RepeatDraft(clock) }
        await read()
        changedElsewhere = words
        stoppedAt = .changed(words, after: stoppedAt)
    }

    // MARK: What stands on the sheet

    /// "Within 10 miles, by Sat · 5 PM".
    var goalLine: String {
        let by = DealTimes.date(terms.by).map { "by \(DealTimes.moment($0, zone: zone))" }
        return ["Within \(FindWorkModel.miles(terms.radiusMiles ?? 10))", by].compactMap(\.self).joined(separator: ", ")
    }

    /// Whether sellers are asked, as the server read it.
    var asks: Bool {
        get { terms.ask ?? reader.seen?.terms.ask ?? false }
        set { terms.ask = newValue }
    }

    /// Where a first offer could come from. Without one it is asked among the rules.
    var suggestedTarget: DealSuggestion? {
        level == .negotiate ? reader.seen?.suggestion("target_cents") : nil
    }

    /// It stands as it was suggested, so where it comes from stands beside it.
    var isTargetSuggested: Bool {
        filledTarget != nil && filledTarget == terms.targetCents
    }

    /// The terms were read back: where the first offer is asked, and what somebody at home shared.
    func wasRead() {
        guard reader.isRead(terms) else { return }
        targetPlace = DealTargetPlace.after(targetPlace, isNegotiating: level == .negotiate, isSuggested: suggestedTarget != nil)
        fillSuggested()
    }

    /// Puts a suggested first offer into its empty field, once.
    private func fillSuggested() {
        guard let cents = suggestedTarget?.cents, filledTarget == nil, target.isEmpty else { return }
        filledTarget = cents
        target = DealMoney.typed(cents: cents)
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
        let endpoint = ListingItemEndpoints.facts(category: category, kind: kind, words: "")
        guard let fresh: ItemFactList = try? await api.request(endpoint), !Task.isCancelled else { return }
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
        (reader.seen?.problems ?? []).filter { problem in
            problem.field.map { Self.rows.contains($0) || $0.hasPrefix("repeat.") } != true
        }.map(\.line)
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
        let ofRepeating = (reader.seen?.problems ?? []).compactMap(\.field).filter { $0.hasPrefix("repeat.") }
        guard let row = (Self.rows + ofRepeating).first(where: { reader.problem($0) != nil }), let words = reader.problem(row) else { return }
        if row == "must" { open = .must }
        if ["query", "by", "radius_miles", "until"].contains(row) { isGoalOpen = true }
        if ["last_cents", "same_day_cents"].contains(row) || row == "target_cents" && targetPlace == .adjust { isAdjusting = true }
        let place = row.hasPrefix("repeat.") ? RepeatFields.place : "findItem.at.\(row)"
        stoppedAt = DealProblemPlace(id: place, words: words, tries: (stoppedAt?.tries ?? 0) + 1)
    }

    /// Only an alert, as it is today: around where they look, with the words, the kind of thing and the price.
    func saveOnly() async -> String? {
        if start.isKept { return start.stays }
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

/// A search of the whole home (`docs/product/deal-agent/11-household-search-contract.md`, section 3).
extension FindItemModel {
    /// What has to be read back before it can start: the terms, and whose search it is.
    struct Asked: Equatable {
        let terms: BuyerTerms
        let shareHome: Bool?
        let repeats: RepeatTerms?
    }

    var asked: Asked? {
        stage == .ready ? Asked(terms: terms, shareHome: reader.shareHome, repeats: reader.repeats) : nil
    }

    var whose: String {
        reader.shareHome.map { $0 ? "home" : "me" } ?? reader.seen?.household?.choice ?? "me"
    }

    /// Somebody at home shared one like it: asked once, before anything starts.
    var existingAtHome: DealHousehold.Existing? {
        guard !isChange, !keepsSeparate, let one = reader.seen?.household?.existing, !one.joined, !one.options.isEmpty else { return nil }
        return one
    }

    /// They follow it already.
    var joinedAtHome: DealHousehold.Existing? {
        reader.seen?.household?.existing.flatMap { !isChange && $0.joined ? $0 : nil }
    }

    func separate() {
        keepsSeparate = true
        asking = nil
    }

    /// Not while somebody types: the step takes the place of the terms.
    func askAboutHome() {
        if reader.isRead(terms) { asking = existingAtHome }
    }
}

extension FindItemModel {
    /// Opens a row's editor, and closes the one that was open.
    func toggle(_ row: Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) {
            // A time that is opened is one they want.
            if row == .by, open != .by, terms.by == nil { terms.by = DealTimes.iso(evening(3)) }
            open = open == row ? nil : row
        }
    }

    /// 5 PM so many days from now, at their home.
    func evening(_ days: Int) -> Date {
        let calendar = DealTimes.calendar(zone)
        let day = calendar.date(byAdding: .day, value: days, to: Date()) ?? Date()
        return calendar.date(bySettingHour: 17, minute: 0, second: 0, of: day) ?? day
    }
}

/// What stands in its rows.
extension FindItemModel {
    var mustText: String {
        guard !terms.must.isEmpty else { return "Nothing in particular" }
        if reader.isRead(terms), let said = reader.seen?.summary.first(where: { $0.label == "Must have" })?.value { return said }
        return "\(DealWords.capital(DealWords.number(terms.must.count))) \(terms.must.count == 1 ? "thing" : "things")"
    }

    /// The clock at their home, where the server knows it.
    var zone: TimeZone {
        reader.seen?.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    /// Theirs, or the server's own.
    var until: Date? {
        DealTimes.date(terms.until ?? reader.seen?.terms.until)
    }
}
