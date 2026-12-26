//
//  ListingItemModel.swift
//  Pantopus
//
//  What a seller confirms about an item and when it changes hands, while they fill it in
//  (`docs/product/deal-agent/12-eight-screens.html`, 28): on the listing form, and on a listing that is up. The words and photos
//  suggest a kind and some answers; a fact is only what the seller taps.
//

import Observation
import SwiftUI

/// The seller's answers and hours as far as they are filled in. The hours say when somebody is at home, so a form that isn't posted
/// keeps them in a file of its own (`UnfinishedItem`), not with its window.
struct ListingItemDraft: Codable, Equatable {
    struct Hours: Codable, Equatable, Identifiable {
        var id = UUID()
        var window: ItemHours
    }

    /// Nil while the words say it.
    var kind: String?
    var choices: [String: String] = [:]
    /// Numbers as they are typed: "seats", "size.w".
    var typed: [String: String] = [:]
    var picksUp = false
    var pickup: [Hours] = [Hours(window: ItemHours(days: [1, 2, 3, 4, 5], from: "16:00", to: "18:00"))]
    var delivers = false
    var delivery: [Hours] = [Hours(window: ItemHours(days: [6], from: "10:00", to: "12:00"))]
    var miles = 10
    /// As typed; empty is free.
    var price = ""
    var loading: String?
    /// A private match alone: the least they want to be left with, as typed, and whether they hand it over themselves.
    var least: String?
    var handsOver: Bool?

    var isEmpty: Bool {
        kind == nil && choices.isEmpty && typed.values.allSatisfy(\.isEmpty) && !picksUp && !delivers && loading == nil
            && (least ?? "").isEmpty && handsOver == nil && pickup.map(\.window) == ListingItemDraft().pickup.map(\.window)
    }
}

@Observable
@MainActor
final class ListingItemModel {
    enum Side: String, CaseIterable {
        case wide = "w"
        case deep = "d"
        case tall = "h"

        var label: String {
            switch self {
            case .wide: "Wide"
            case .deep: "Deep"
            case .tall: "Tall"
            }
        }
    }

    /// Where a listing that is up was read.
    struct Opened: Equatable {
        var kind: String?
        var facts: [String: ItemFactValue]
        var handoff: ItemHandoff?
        var version: Int
        var category: String
    }

    var draft: ListingItemDraft {
        didSet { if draft != oldValue, !problems.isEmpty { check() } }
    }

    /// Something free can't have a price for delivery.
    var isFree = false
    /// Only people it fits will see it: it is collected, and its hours have to be there.
    var isPrivate = false
    /// What was confirmed while it was a private match, once it isn't one any more: proposed again, never taken along.
    private var carried: [String: ItemFactValue] = [:]

    private(set) var list: ItemFactList?
    /// The list couldn't be read: the listing can still go out without it.
    private(set) var isUnread = false
    private(set) var problems: [String: String] = [:]
    /// The first row that keeps it from being saved, once it was tried.
    var stoppedAt: DealProblemPlace?
    private(set) var opened: Opened?
    @ObservationIgnored let api: APIClient
    @ObservationIgnored private var readCategory: String?
    @ObservationIgnored private var readKind: String?

    init(draft: ListingItemDraft = ListingItemDraft(), api: APIClient = .shared) {
        self.draft = draft
        self.api = api
    }

    /// A listing that is up, as it is now.
    func open(_ block: ListingItemBlock, category: String) {
        let facts = Dictionary(block.facts.compactMap { fact in fact.value.map { (fact.key, $0) } }) { first, _ in first }
        let handoff = block.handoff?.editable
        opened = Opened(kind: block.kind, facts: facts, handoff: handoff, version: block.factsVersion, category: category)
        var draft = ListingItemDraft()
        draft.kind = block.kind
        for (key, value) in facts {
            switch value {
            case let .choice(choice): draft.choices[key] = choice
            case let .count(number): draft.typed[key] = "\(number)"
            case let .size(size):
                draft.typed["\(key).w"] = Self.typed(size.wide)
                draft.typed["\(key).d"] = Self.typed(size.deep)
                draft.typed["\(key).h"] = Self.typed(size.tall)
            }
        }
        if let windows = handoff?.pickup?.windows {
            draft.picksUp = true
            draft.pickup = windows.map { ListingItemDraft.Hours(window: $0) }
        }
        if let delivery = handoff?.delivery {
            draft.delivers = true
            draft.delivery = delivery.windows.map { ListingItemDraft.Hours(window: $0) }
            draft.miles = delivery.miles
            draft.price = delivery.priceCents == 0 ? "" : DealMoney.typed(cents: delivery.priceCents)
        }
        draft.loading = handoff?.loading
        problems = [:]
        stoppedAt = nil
        self.draft = draft
    }

    // MARK: What can be confirmed

    /// Read again a moment after the words changed. Another category starts over; the same one keeps its list meanwhile.
    func read(category: String, words: String) async {
        if category != readCategory {
            list = nil
            isUnread = false
        } else if list != nil, draft.kind == readKind {
            try? await Task.sleep(for: .milliseconds(700))
        }
        guard !Task.isCancelled else { return }
        do {
            let fresh: ItemFactList = try await api.request(ListingItemEndpoints.facts(category: category, kind: draft.kind, words: words))
            guard !Task.isCancelled else { return }
            take(fresh, category: category)
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealItemsFlags.shared.recheck() }
            isUnread = list == nil
        }
    }

    /// From an answer that came with a draft from photos.
    func take(_ fresh: ItemFactList, category: String) {
        list = fresh
        isUnread = false
        readCategory = category
        readKind = draft.kind
        // A kind that isn't in this category goes; the words say another.
        if let kind = draft.kind, !fresh.kinds.contains(where: { $0.kind == kind }) { draft.kind = nil }
    }

    func choose(kind: String) {
        draft.kind = kind
    }

    var facts: [ItemFactList.Fact] {
        (list?.facts ?? []).filter { ["yes_no", "count", "size"].contains($0.type) }
    }

    var hasList: Bool {
        list?.kinds.isEmpty == false
    }

    /// Chosen by the seller, or what the words say.
    var kind: String? {
        draft.kind ?? list?.kind
    }

    var kindLabel: String? {
        list?.kinds.first { $0.kind == kind }?.label
    }

    var asksLoading: Bool {
        draft.picksUp && list?.needsLoading == true
    }

    // MARK: Its answers

    func isAnswered(_ fact: ItemFactList.Fact) -> Bool {
        switch fact.type {
        case "yes_no": draft.choices[fact.key] != nil
        case "count": draft.typed[fact.key]?.isEmpty == false
        default: Side.allCases.contains { draft.typed["\(fact.key).\($0.rawValue)"]?.isEmpty == false }
        }
    }

    func suggested(for fact: ItemFactList.Fact) -> ItemFactValue? {
        carried[fact.key] ?? fact.suggested
    }

    func use(_ value: ItemFactValue, for fact: ItemFactList.Fact) {
        switch value {
        case let .choice(choice): draft.choices[fact.key] = choice
        case let .count(number): draft.typed[fact.key] = "\(number)"
        case let .size(size):
            draft.typed["\(fact.key).w"] = Self.typed(size.wide)
            draft.typed["\(fact.key).d"] = Self.typed(size.deep)
            draft.typed["\(fact.key).h"] = Self.typed(size.tall)
        }
    }

    func proposeAgain() {
        carried.merge(answers) { _, now in now }
        draft.choices = [:]
        draft.typed = [:]
    }

    func takeBack(_ fact: ItemFactList.Fact) {
        draft.choices[fact.key] = nil
        draft.typed[fact.key] = nil
        for side in Side.allCases {
            draft.typed["\(fact.key).\(side.rawValue)"] = nil
        }
    }

    /// Nil for one that isn't answered; a problem for one that can't be right.
    private func value(of fact: ItemFactList.Fact) -> Result<ItemFactValue?, ItemFactProblem> {
        guard isAnswered(fact) else { return .success(nil) }
        switch fact.type {
        case "yes_no":
            return .success(draft.choices[fact.key].map(ItemFactValue.choice))
        case "count":
            return Self.number(draft.typed[fact.key] ?? "", least: fact.min ?? 1, most: fact.max ?? 999).map(Optional.some)
        default:
            let sides = Side.allCases.map { draft.typed["\(fact.key).\($0.rawValue)"] ?? "" }
            return Self.size(sides, most: Double(fact.max ?? 240)).map(Optional.some)
        }
    }

    static func number(_ typed: String, least: Int, most: Int) -> Result<ItemFactValue, ItemFactProblem> {
        guard let number = Int(typed), number >= least, number <= most else {
            return .failure(ItemFactProblem(words: "From \(least) to \(most)."))
        }
        return .success(.count(number))
    }

    /// Wide, deep and tall, to a tenth of an inch.
    static func size(_ typed: [String], most: Double) -> Result<ItemFactValue, ItemFactProblem> {
        var sides: [Double] = []
        for text in typed {
            guard let side = Double(text), side > 0, side <= most else { continue }
            sides.append((side * 10).rounded() / 10)
        }
        guard sides.count == 3 else { return .failure(ItemFactProblem(words: "Fill in all three, up to \(Int(most)) inches each.")) }
        return .success(.size(ItemSize(wide: sides[0], deep: sides[1], tall: sides[2])))
    }

    /// True when it can go out. What is wrong stands at its row; `isTrying`: and the first of them comes into sight.
    @discardableResult
    func check(isTrying: Bool = false) -> Bool {
        var found: [(place: String, words: String)] = []
        for fact in facts {
            if case let .failure(problem) = value(of: fact) { found.append((fact.key, problem.words)) }
        }
        if draft.picksUp || isPrivate, let words = Self.problem(in: draft.pickup, none: "Say when it can be picked up.") {
            found.append(("pickup", words))
        }
        if draft.delivers, !isPrivate {
            if let words = Self.problem(in: draft.delivery, none: "Say when you can bring it.") { found.append(("delivery", words)) }
            if !isFree, (DealMoney.cents(typed: draft.price) ?? 0) > 100_000 { found.append(("price", "Up to $1,000.")) }
        }
        problems = Dictionary(found) { first, _ in first }
        if isTrying, let first = found.first {
            stoppedAt = DealProblemPlace(id: "item.at.\(first.place)", words: first.words, tries: (stoppedAt?.tries ?? 0) + 1)
        }
        return found.isEmpty
    }

    private static func problem(in hours: [ListingItemDraft.Hours], none: String) -> String? {
        if hours.isEmpty { return none }
        if hours.contains(where: \.window.days.isEmpty) { return "Choose at least one day." }
        if hours.contains(where: { $0.window.from >= $0.window.to }) {
            return "A day has to end after it starts. For a night, add two times."
        }
        return nil
    }

    // MARK: What is sent

    /// Every answer there is, by the kind it belongs to.
    var answers: [String: ItemFactValue] {
        var out: [String: ItemFactValue] = [:]
        for fact in facts {
            if case let .success(value?) = value(of: fact) { out[fact.key] = value }
        }
        return out
    }

    /// For a new listing; nil where this category has no list.
    var itemBody: ItemFactsBody? {
        guard hasList, let kind = list?.kind else { return nil }
        return ItemFactsBody(kind: kind, facts: answers.mapValues { $0 })
    }

    /// Nil while neither is on: the listing doesn't say.
    var handoff: ItemHandoff? {
        guard draft.picksUp || draft.delivers else { return nil }
        // Where nobody has to load it, what was said before stays.
        let loading = list?.needsLoading == true ? draft.loading : opened?.handoff?.loading
        return ItemHandoff(
            pickup: draft.picksUp ? ItemHandoff.Pickup(windows: draft.pickup.map(\.window)) : nil,
            delivery: draft.delivers ? ItemHandoff.Delivery(
                miles: draft.miles,
                priceCents: isFree ? 0 : DealMoney.cents(typed: draft.price) ?? 0,
                windows: draft.delivery.map(\.window)
            ) : nil,
            loading: draft.picksUp ? loading : nil
        )
    }

    /// What was changed on a listing that is up; nil where nothing was. A form left open elsewhere can't undo a correction with it.
    var changes: ItemChangesBody? {
        guard let opened else { return nil }
        var facts: [String: ItemFactValue?] = [:]
        let now = answers
        for (key, value) in now where opened.facts[key] != value {
            facts[key] = .some(value)
        }
        for key in opened.facts.keys where now[key] == nil && self.facts.contains(where: { $0.key == key }) {
            facts.updateValue(nil, forKey: key)
        }
        let kind = list?.kind == opened.kind ? nil : list?.kind
        let handoff = handoff
        let item = facts.isEmpty && kind == nil ? nil : ItemFactsBody(kind: kind ?? opened.kind, facts: facts)
        guard item != nil || handoff != opened.handoff else { return nil }
        return ItemChangesBody(item: item, handoff: handoff == opened.handoff ? .same : .now(handoff), factsVersion: opened.version)
    }

    /// All of a private thing's facts, as they are sent for one.
    var privateBody: PrivateFactsBody? {
        (list?.kind ?? opened?.kind).map { PrivateFactsBody(kind: $0, facts: answers) }
    }

    /// Something said before is said otherwise now, or taken back: that changes what people offered on.
    var isCorrection: Bool {
        guard let opened else { return false }
        let now = answers
        return list?.kind != opened.kind && !opened.facts.isEmpty || opened.facts.contains { now[$0.key] != $0.value }
    }

    static func typed(_ inches: Double) -> String {
        inches.truncatingRemainder(dividingBy: 1) == 0 ? "\(Int(inches))" : String(format: "%.1f", inches)
    }
}

struct ItemFactProblem: Error {
    let words: String
}
