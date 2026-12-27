//
//  ItemTermsModel.swift
//  Pantopus
//
//  The terms of an offer on an item while they are written (`docs/product/deal-agent/12-eight-screens.html`, 30): the price of the
//  item alone, how and when it changes hands, and who loads it. The same for an offer that is sent and for one that is only
//  discussed.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemTermsModel {
    /// Which hours: one of the seller's, any other, or none said.
    enum When: Equatable {
        case hours(String)
        case other
        case any
    }

    struct Draft: Equatable {
        /// As typed, for the item alone.
        var price = ""
        var way = "pickup"
        /// Nil until it is chosen.
        var when: When?
        var starts: Date?
        var ends: Date?
        /// `buyer`, `seller`, or empty for left open.
        var loading = ""
    }

    var draft: Draft {
        didSet { if draft != oldValue { onChange?() } }
    }

    private(set) var choices: ItemChoices
    private(set) var factsVersion: Int
    /// "They ask $450."
    private(set) var askingLine: String?
    let isFree: Bool
    /// A pickup may leave the hour open.
    let mayBeAnyTime: Bool
    /// The buyer reads "their hours", the seller "your hours".
    let isBuyer: Bool
    @ObservationIgnored var onChange: (() -> Void)?

    init(
        choices: ItemChoices,
        terms: ItemTerms,
        askingLine: String? = nil,
        isFree: Bool = false,
        mayBeAnyTime: Bool,
        isBuyer: Bool
    ) {
        self.choices = choices
        factsVersion = terms.factsVersion
        self.askingLine = askingLine
        self.isFree = isFree
        self.mayBeAnyTime = mayBeAnyTime
        self.isBuyer = isBuyer
        draft = Self.draft(of: terms, choices: choices)
    }

    private static func draft(of terms: ItemTerms, choices: ItemChoices) -> Draft {
        var draft = Draft()
        draft.price = terms.itemCents > 0 ? DealMoney.typed(cents: terms.itemCents) : ""
        draft.way = terms.handoff
        draft.loading = terms.loading ?? ""
        draft.starts = DealTimes.date(terms.startsAt)
        draft.ends = DealTimes.date(terms.endsAt)
        if let starts = draft.starts, let ends = draft.ends {
            let hours = choices.ways.first { $0.handoff == terms.handoff }?.hours ?? []
            draft.when = hours.first { holds($0, starts, ends) }.map { .hours($0.id) } ?? .other
        }
        return draft
    }

    private static func holds(_ hours: ItemChoices.Hours, _ starts: Date, _ ends: Date) -> Bool {
        guard let from = DealTimes.date(hours.startsAt), let to = DealTimes.date(hours.endsAt) else { return false }
        return from <= starts && ends <= to
    }

    /// The listing changed: what was chosen stays while it can. Only a day among hours that aren't the seller's any more is
    /// chosen again.
    func follow(_ form: ItemOfferForm, movedHours: Bool) {
        choices = form.choices
        factsVersion = form.factsVersion
        askingLine = form.askingLine
        var next = draft
        let isGone = way?.enabled != true
        if isGone { next.way = form.terms.handoff }
        if isGone || movedHours, next.when != .any || isGone { (next.when, next.starts, next.ends) = (nil, nil, nil) }
        draft = next
    }

    // MARK: How

    var zone: TimeZone {
        choices.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    var way: ItemChoices.Way? {
        choices.ways.first { $0.handoff == draft.way }
    }

    func choose(way: String) {
        guard way != draft.way else { return }
        var next = draft
        next.way = way
        (next.when, next.starts, next.ends) = (nil, nil, nil)
        draft = next
    }

    // MARK: When

    var hours: [ItemChoices.Hours] {
        way?.hours ?? []
    }

    /// The seller's own, where one of them was chosen.
    var chosenHours: ItemChoices.Hours? {
        guard case let .hours(id)? = draft.when else { return nil }
        return hours.first { $0.id == id }
    }

    /// A day of the seller's starts with its first hour.
    func choose(_ hours: ItemChoices.Hours) {
        guard let from = DealTimes.date(hours.startsAt), let to = DealTimes.date(hours.endsAt) else { return }
        var next = draft
        next.when = .hours(hours.id)
        next.starts = from
        next.ends = min(from.addingTimeInterval(3600), to)
        draft = next
    }

    func chooseOther() {
        var next = draft
        if next.starts == nil {
            let time = DealTimes.proposed(opens: Date().addingTimeInterval(24 * 3600), closes: nil, length: 3600)
            (next.starts, next.ends) = (time.starts, time.ends)
        }
        next.when = .other
        draft = next
    }

    func chooseAny() {
        var next = draft
        (next.when, next.starts, next.ends) = (.any, nil, nil)
        draft = next
    }

    /// Another start keeps how long it is; the end stays on its day.
    func start(at date: Date) {
        guard let starts = draft.starts, let ends = draft.ends else { return }
        var next = draft
        next.starts = date
        next.ends = date.addingTimeInterval(max(ends.timeIntervalSince(starts), 900))
        draft = next
    }

    func end(at date: Date) {
        draft.ends = date
    }

    /// It can be asked for all the same; the review says so too.
    var isOutsideHours: Bool {
        guard let hours = chosenHours, let starts = draft.starts, let ends = draft.ends else { return false }
        return !Self.holds(hours, starts, ends)
    }

    /// "Today · 4–5 PM", for what was chosen before the listing changed.
    var whenText: String? {
        guard let starts = draft.starts, let ends = draft.ends else { return draft.when == .any ? "Any time" : nil }
        let day = DealTimes.calendar(zone).isDateInToday(starts) ? "Today" : DealTimes.day(starts, zone: zone)
        return "\(day) \u{00B7} \(DealTimes.range(starts, ends, zone: zone))"
    }

    // MARK: What it comes to

    var asksLoading: Bool {
        draft.way == "pickup" && choices.loading != nil
    }

    var itemCents: Int? {
        isFree ? 0 : DealMoney.cents(typed: draft.price)
    }

    func terms(until: Date? = nil) -> ItemTerms {
        ItemTerms(
            factsVersion: factsVersion,
            itemCents: itemCents ?? 0,
            handoff: draft.way,
            startsAt: draft.starts.map(DealTimes.iso),
            endsAt: draft.ends.map(DealTimes.iso),
            loading: asksLoading && !draft.loading.isEmpty ? draft.loading : nil,
            expiresAt: until.map(DealTimes.iso)
        )
    }

    /// What has to be right before it can be looked at.
    var problem: String? {
        if !isFree {
            guard let cents = itemCents, cents >= 100 else { return "Name a price of $1 or more." }
        }
        guard way?.enabled == true else { return "Choose how \(isBuyer ? "you get it" : "they get it")." }
        switch draft.when {
        case nil: return mayBeAnyTime && draft.way == "pickup" ? "Choose a time, or \u{201C}Any time\u{201D}." : "Choose a time first."
        case .any?: return nil
        case .hours?, .other?:
            guard let starts = draft.starts, let ends = draft.ends else { return "Choose when it starts and when it ends." }
            if ends <= starts || !DealTimes.calendar(zone).isDate(starts, inSameDayAs: ends) {
                return "It has to end after it starts, on the same day."
            }
            return starts <= Date() ? "That time has passed. Choose another one." : nil
        }
    }
}
