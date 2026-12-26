//
//  NegotiateDraft.swift
//  Pantopus
//
//  "Negotiate for me" for a poster while it is written (`docs/product/deal-agent/05-negotiation-contract.md`, section 7.1): the
//  first offer and the last one, what some more is worth, what they can bring themself, and what may be asked. What
//  Pantopus may then do is always the server's to say.
//

import Foundation

struct NegotiateDraft: Equatable {
    typealias Requirement = LetPantopusModel.Requirement

    var level = DealLevel.assist
    /// As typed.
    var target = ""
    var last = ""
    /// What more is worth, by the thing.
    var more: [String: String] = [:]
    var provides: Set<String> = []
    var questions = Set(DealQuestion.allCases)

    init() {}

    init(_ terms: PosterTerms) {
        level = DealLevel(rawValue: terms.level) ?? .assist
        target = DealMoney.typed(cents: terms.targetCents)
        last = DealMoney.typed(cents: terms.lastCents)
        let trades = terms.trades ?? []
        let worth = trades.filter { $0.kind == "include" }.map { ($0.key, DealMoney.typed(cents: $0.upToCents)) }
        more = Dictionary(worth) { first, _ in first }
        provides = Set(trades.filter { $0.kind == "supply" }.map(\.key))
        questions = terms.questions.map { Set($0.compactMap(DealQuestion.init(rawValue:))) } ?? questions
    }

    /// It makes offers of its own. With "Handle everything" only from a first offer the poster set themselves.
    var isOn: Bool {
        level == .negotiate || level == .handle && DealMoney.cents(typed: target) != nil
    }

    /// Only for something that isn't a must.
    static func tradeable(_ asked: [Requirement], must: Set<String>) -> [Requirement] {
        asked.filter { !must.contains($0.id) }
    }

    /// Into the terms as they are sent. With "Assist me" none of it goes along.
    func fill(_ terms: inout PosterTerms, asked: [Requirement], must: Set<String>) {
        terms.level = level.rawValue
        terms.targetCents = isOn ? DealMoney.cents(typed: target) : nil
        terms.lastCents = isOn ? DealMoney.cents(typed: last) : nil
        terms.questions = isOn ? DealQuestion.allCases.filter(questions.contains).map(\.rawValue) : nil
        guard isOn else { return terms.trades = nil }
        let mine = asked.filter { $0.isSupply && provides.contains($0.id) }
        let worth = Self.tradeable(asked, must: must).filter { item in !mine.contains { $0.id == item.id } }.compactMap { item in
            DealMoney.cents(typed: more[item.id] ?? "").map { DealTrade(kind: "include", key: item.id, upToCents: $0) }
        }
        terms.trades = worth + mine.map { DealTrade(kind: "supply", key: $0.id, upToCents: nil) }
    }

    // MARK: What the rows say

    /// "Haul-away: up to $15".
    func moreText(_ items: [Requirement]) -> String {
        let said = items.compactMap { item in
            DealMoney.cents(typed: more[item.id] ?? "").map { "\(item.short ?? item.label): up to \(DealMoney.text(cents: $0))" }
        }
        return said.isEmpty ? "None" : said.joined(separator: " · ")
    }

    /// "Rake and bags".
    func providesText(_ asked: [Requirement]) -> String {
        let mine = asked.filter { $0.isSupply && provides.contains($0.id) }.map { $0.short ?? $0.label }
        guard let first = mine.first else { return "Nothing" }
        return ([first] + mine.dropFirst().map { $0.lowercased() }).formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
    }

    /// "Four things".
    var questionsText: String {
        switch questions.count {
        case 0: "Nothing"
        case 1: DealQuestion.allCases.first(where: questions.contains)?.label ?? "One thing"
        default: "\(DealWords.capital(DealWords.number(questions.count))) things"
        }
    }

    /// The rows on "Review task", as the server's own summary has them.
    static func rows(_ terms: PosterTerms, asked: [Requirement]) -> [DealRowDTO] {
        let draft = NegotiateDraft(terms)
        guard draft.isOn else { return [] }
        var rows = [
            DealRowDTO(label: "First offer", value: terms.targetCents.map(DealMoney.text(cents:)) ?? "Not said"),
            DealRowDTO(label: "Last offer", value: terms.lastCents.map(DealMoney.text(cents:)) ?? "None")
        ]
        let worth = asked.filter { item in terms.trades?.contains { $0.kind == "include" && $0.key == item.id } == true }
        if !worth.isEmpty { rows.append(DealRowDTO(label: "Worth more to me", value: draft.moreText(worth))) }
        if !draft.provides.isEmpty { rows.append(DealRowDTO(label: "I can provide", value: draft.providesText(asked))) }
        rows.append(DealRowDTO(label: "I may ask about", value: draft.questionsText))
        return rows
    }
}
