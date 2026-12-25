//
//  BidFormModel+Words.swift
//  Pantopus
//
//  What the bid form says of what is filled in (`docs/product/deal-agent/02-pilot-contract.md`, sections 4 and 15).
//

import Foundation

extension BidFormModel {
    /// How much of what the poster asked for the bid covers.
    struct Coverage {
        let title: String
        let line: String
        let tone: DealCard.Tone
    }

    /// What the poster asks a helper for.
    var rows: [GigRequirementRow] {
        (gig?.requirements ?? []).filter { !$0.isPosters }
    }

    /// What the poster has: "The poster has: rake and bags".
    var posters: [GigRequirementRow] {
        (gig?.requirements ?? []).filter(\.isPosters)
    }

    var isEditing: Bool {
        bid?.status.map { ViewerBidStatus.mutable.contains($0.lowercased()) } == true
    }

    /// "Leaf cleanup · Saturday".
    var heading: String {
        guard let gig else { return "" }
        let day = starts ?? DealTimes.date(gig.timeWindowStart ?? gig.scheduledStart)
        return [gig.title, day.map { DealTimes.longDay($0, zone: zone) }].compactMap(\.self).joined(separator: " · ")
    }

    var screenTitle: String {
        switch target.kind {
        case .bid: isEditing ? "Edit bid" : gig.map(Self.isLicensed) == true ? "Send a quote" : "Send a bid"
        case .yes, .suggest: isEditing ? "Edit offer" : "Send an offer"
        }
    }

    /// On a price the poster set nobody bids: people make an offer.
    var noun: String {
        target.kind == .bid ? "bid" : "offer"
    }

    private static func isLicensed(_ gig: GigDTO) -> Bool {
        GigComposeCategory.from(backendCategory: gig.category)?.isLicensedWork == true
    }

    /// Over the server's reason for a no, so that it doesn't read like one more hint about the bid.
    var refusalTitle: String? {
        guard refusal != nil, refused != nil else { return nil }
        return isEditing ? "Your change wasn\u{2019}t sent." : "Your \(noun) wasn\u{2019}t sent."
    }

    /// Nothing about the bid itself would change that answer: the work needs a license, for example.
    var isClosedToThem: Bool {
        refused == .person
    }

    var totalCents: Int? {
        DealMoney.cents(typed: total)
    }

    var totalText: String? {
        totalCents.map(DealMoney.text(cents:))
    }

    var timeText: String {
        guard let starts, let ends else { return "Choose" }
        let window = DealTimes.date(gig?.timeWindowStart ?? gig?.scheduledStart)
        let isThatDay = window.map { DealTimes.calendar(zone).isDate($0, inSameDayAs: starts) } ?? false
        let hours = DealTimes.range(starts, ends, zone: zone)
        let said = isThatDay ? hours : "\(DealTimes.day(starts, zone: zone)) · \(hours)"
        return [said, zoneName].compactMap(\.self).joined(separator: " ")
    }

    /// The clock at the task: a helper's hours are meant there.
    var zone: TimeZone {
        gig?.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    /// "Pacific time", when this phone's clock is another one.
    var zoneName: String? {
        DealTimes.name(of: zone, at: starts ?? Date())
    }

    var extrasText: String {
        let sum = extras.values.compactMap { DealMoney.cents(typed: $0.amount) }.reduce(0, +)
        return sum == 0 ? "None" : DealMoney.text(cents: sum)
    }

    func extraText(_ option: GigExtraOption) -> String {
        guard let extra = extras[option.key], let cents = DealMoney.cents(typed: extra.amount) else { return "None" }
        return extra.quantity > 1 ? "\(extra.quantity) · \(DealMoney.text(cents: cents))" : DealMoney.text(cents: cents)
    }

    /// Whether everything is covered, in the words of the contract's section 15. Nil where the task asks for nothing.
    var coverage: Coverage? {
        guard !rows.isEmpty else { return nil }
        let left = rows.filter { answers[$0.key] == .excluded }.count
        let open = rows.filter { answers[$0.key] == nil }.count
        let unsure = rows.filter { answers[$0.key] == .unsure }.count
        if left > 0 {
            let title = left == 1 ? "One requirement isn\u{2019}t covered"
                : "\(DealWords.capital(DealWords.number(left))) requirements aren\u{2019}t covered"
            let line = "The poster asked for \(left == 1 ? "it" : "them"). You can still send the \(noun)."
            return Coverage(title: title, line: line, tone: .warning)
        }
        if open > 0 {
            let title = open == 1 ? "One thing isn\u{2019}t answered yet"
                : "\(DealWords.capital(DealWords.number(open))) things aren\u{2019}t answered yet"
            return Coverage(title: title, line: "The poster will see \u{201C}not said\u{201D}.", tone: .warning)
        }
        if unsure > 0 {
            let title = "You\u{2019}re unsure about \(DealWords.number(unsure))"
            return Coverage(title: title, line: "The poster will see that.", tone: .warning)
        }
        let title = rows.count == 1 ? "The one requirement is covered" : "All \(DealWords.number(rows.count)) requirements covered"
        return Coverage(title: title, line: "Review your take-home estimate next.", tone: .info)
    }

    /// The price the poster set, for someone who suggests another: "$85".
    var postedText: String? {
        target.kind == .suggest ? gig?.price.map { DealMoney.text(cents: Int(($0 * 100).rounded())) } : nil
    }

    /// What a suggested price still needs, once one is typed: it is more than the posted one and says why.
    var stillNeeds: String? {
        guard target.kind == .suggest, let totalCents, let price = gig?.price else { return nil }
        if totalCents <= Int((price * 100).rounded()) { return "Enter more than \(postedText ?? "")." }
        if note.trimmingCharacters(in: .whitespacesAndNewlines).count < 5 { return "Say why, in a few words." }
        return nil
    }

    /// The price is one that can be sent.
    var canReview: Bool {
        totalCents != nil && stillNeeds == nil && !isLooking && !isSending
    }

    var draft: BidDraft {
        BidDraft(
            total: total,
            startsAt: starts.map(DealTimes.iso),
            endsAt: ends.map(DealTimes.iso),
            answers: answers,
            extras: extras,
            note: note,
            bidUpdatedAt: isEditing ? bid?.updatedAt : nil
        )
    }

    /// What the bid says about the task's rows, and what part of the total is for what.
    var scope: GigBidScope? {
        guard gig?.requirements != nil else { return nil }
        return GigBidScope(
            version: gig?.scopeVersion,
            answers: rows.map { GigBidScope.Answer(key: $0.key, answer: answers[$0.key] ?? .unsure) },
            extras: extraOptions.compactMap { option in
                guard let extra = extras[option.key], extra.quantity > 0,
                      let cents = DealMoney.cents(typed: extra.amount) else { return nil }
                return GigBidScope.Extra(key: option.key, quantity: extra.quantity, amountCents: cents)
            }
        )
    }

    // MARK: The helper's time

    /// The time inside which the helper may choose: the task's own, where it says one.
    var window: ClosedRange<Date>? {
        guard let opens = DealTimes.date(gig?.timeWindowStart), let closes = DealTimes.date(gig?.timeWindowEnd), closes > opens else {
            return nil
        }
        return max(opens, Date())...max(closes, max(opens, Date()))
    }

    /// The first time to offer when the row is opened: the start of the task's window, for as long as the poster says.
    func proposeTime() {
        guard starts == nil else { return }
        let opens = DealTimes.date(gig?.timeWindowStart ?? gig?.scheduledStart)
        // A window that is open already starts with the next quarter hour that leaves time to send this.
        let quarters = (Date().timeIntervalSinceReferenceDate / 900 + 1).rounded(.up)
        let soon = Date(timeIntervalSinceReferenceDate: quarters * 900)
        let from = opens.map { $0 > Date() ? $0 : soon } ?? Self.nextHour
        let length = max(gig?.estimatedDuration ?? 1, 0.25) * 3600
        starts = from
        ends = min(from.addingTimeInterval(length), window?.upperBound ?? .distantFuture)
    }

    /// Another start keeps how long it takes.
    func setStart(_ date: Date) {
        let length = starts.flatMap { from in ends.map { $0.timeIntervalSince(from) } } ?? 3600
        starts = date
        ends = min(date.addingTimeInterval(length), window?.upperBound ?? .distantFuture)
    }

    func clearTime() {
        starts = nil
        ends = nil
        opensTime = false
    }

    private static var nextHour: Date {
        Calendar.current.nextDate(after: Date(), matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? Date()
    }
}
