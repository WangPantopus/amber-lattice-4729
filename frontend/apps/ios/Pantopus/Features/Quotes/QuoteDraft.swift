//
//  QuoteDraft.swift
//  Pantopus
//
//  What the quote sheet and the final bill share (business Wave C): a line as
//  it is typed (what, price), and the typed words turned into cents at the API
//  boundary. Nothing is added up here; every total is the server's.
//

import Foundation

/// One line as typed.
struct QuoteDraftLine: Identifiable, Hashable {
    var id = UUID()
    var what = ""
    /// Dollars as typed, like "125.50": the price of one.
    var price = ""
    /// Kept from a quote that had one; the sheet itself starts every line at one.
    var quantity = 1
    /// On a quote: the service this line was filled from, or the service of the quote it came with.
    var serviceId: String?

    var isBlank: Bool {
        what.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && price.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

enum QuoteDraft {
    /// The typed lines for the server, or the sentence that says what is missing.
    static func items(_ lines: [QuoteDraftLine]) -> Result<[CreateBusinessInvoiceLineItem], DraftError> {
        var items: [CreateBusinessInvoiceLineItem] = []
        for (index, line) in lines.enumerated() {
            let what = line.what.trimmingCharacters(in: .whitespacesAndNewlines)
            let which = lines.count > 1 ? " for line \(index + 1)" : ""
            guard !what.isEmpty else { return .failure(DraftError("Say what it's for\(which).")) }
            guard let cents = BusinessMoneyFormat.cents(fromDollars: line.price) else {
                return .failure(DraftError("Enter a price\(which), like 125 or 125.50."))
            }
            items.append(CreateBusinessInvoiceLineItem(
                description: String(what.prefix(255)),
                amountCents: cents,
                quantity: line.quantity
            ))
        }
        return .success(items)
    }

    /// The lines priced so far, for a preview: a line without a price waits, one without words still counts.
    static func pricedItems(_ lines: [QuoteDraftLine]) -> [CreateBusinessInvoiceLineItem] {
        lines.compactMap { line in
            guard let cents = BusinessMoneyFormat.cents(fromDollars: line.price) else { return nil }
            let what = line.what.trimmingCharacters(in: .whitespacesAndNewlines)
            return CreateBusinessInvoiceLineItem(
                description: what.isEmpty ? "Item" : String(what.prefix(255)),
                amountCents: cents,
                quantity: line.quantity
            )
        }
    }

    /// An optional amount: nil when blank or zero.
    static func amount(_ text: String, named name: String) -> Result<Int?, DraftError> {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if typed.isEmpty || typed.range(of: #"^\$?0+([.,]0{0,2})?$"#, options: .regularExpression) != nil { return .success(nil) }
        guard let cents = BusinessMoneyFormat.cents(fromDollars: typed) else {
            return .failure(DraftError("Enter the \(name) as an amount, like 50 or 50.25."))
        }
        return .success(cents)
    }

    /// Cents as someone would type them: 27000 → "270", 27050 → "270.50".
    static func typed(_ cents: Int) -> String {
        let rest = cents % 100
        return rest == 0 ? "\(cents / 100)" : "\(cents / 100)." + (rest < 10 ? "0\(rest)" : "\(rest)")
    }
}

/// Visit terms travel in the existing private quote note. Only the first visit is priced by the quote.
struct QuoteVisitTerms {
    enum Cadence: String, CaseIterable {
        case once = "One visit only"
        case weekly = "Weekly"
        case fortnightly = "Every two weeks"
        case fourWeeks = "Every four weeks"
        case monthly = "Monthly"
    }

    static let firstVisit = "The quoted total covers the first visit only."
    var included = ""
    var excluded = ""
    var setup = ""
    var cadence = Cadence.once {
        didSet { if cadence == .once { repeatTotal = "" } }
    }

    var repeatTotal = ""
    var team = ""
    var changes = ""

    private func clean(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var repeats: String {
        guard cadence != .once else { return "No repeats offered." }
        let price = BusinessMoneyFormat.cents(fromDollars: repeatTotal).map { BusinessMoneyFormat.money($0) + " total per visit" }
            ?? (clean(repeatTotal).isEmpty ? "price pending a separate quote" : "check the repeat price")
        return "Optional repeats — \(cadence.rawValue), \(price). Each visit needs separate approval and an available time."
    }

    func summary(scheduled: Bool) -> String {
        var lines = [
            Self.firstVisit,
            "Work per visit — " + clean(included),
            "Excluded — " + clean(excluded),
            "First visit only — " + clean(setup)
        ]
        if !scheduled { lines.append("Time to be agreed.") }
        lines.append(repeats)
        lines.append("Team — " + (clean(team).isEmpty ? "To be confirmed" : clean(team)))
        lines.append("Changes and cancellations — " + clean(changes))
        return lines.joined(separator: "\n")
    }

    /// The visit terms a sent note starts with, back in their fields, and the business's own words after them. Nil for a
    /// note without them, or with words changed by hand: that one stays as the customer read it.
    static func read(_ note: String) -> (terms: QuoteVisitTerms, rest: String)? {
        let parts = note.components(separatedBy: "\n\n")
        let lines = parts[0].components(separatedBy: "\n")
        func after(_ start: String) -> String {
            lines.first { $0.hasPrefix(start) }.map { String($0.dropFirst(start.count)) } ?? ""
        }
        var terms = QuoteVisitTerms()
        terms.included = after("Work per visit — ")
        terms.excluded = after("Excluded — ")
        terms.setup = after("First visit only — ")
        let repeats = after("Optional repeats — ")
        terms.cadence = Cadence.allCases.first { repeats.hasPrefix("\($0.rawValue), ") } ?? .once
        let price = repeats.dropFirst(terms.cadence.rawValue.count + 2)
        if price.hasPrefix("$"), let end = price.range(of: " total per visit") {
            terms.repeatTotal = String(price[..<end.lowerBound].dropFirst())
        }
        let team = after("Team — ")
        terms.team = team == "To be confirmed" ? "" : team
        terms.changes = after("Changes and cancellations — ")
        guard [true, false].contains(where: { terms.summary(scheduled: $0) == parts[0] }) else { return nil }
        return (terms, parts.dropFirst().joined(separator: "\n\n"))
    }

    var problem: String? {
        if clean(included).isEmpty { return "Describe the work covered by this quote." }
        if clean(excluded).isEmpty { return "Say what is excluded or enter “None”." }
        if clean(setup).isEmpty { return "Describe the first visit setup or enter “None”." }
        if cadence != .once, !clean(repeatTotal).isEmpty, BusinessMoneyFormat.cents(fromDollars: repeatTotal) == nil {
            return "Enter a positive total or leave it blank for a separate quote."
        }
        if clean(changes).isEmpty { return "Explain how to move, skip or cancel a visit." }
        return nil
    }
}

extension QuoteSendViewModel {
    /// Visit terms go back into their fields, so a new price, time or repeat can't leave the old words standing.
    func fill(note words: String?) {
        let sent = words.flatMap(QuoteVisitTerms.read)
        visits = sent?.terms
        note = sent?.rest ?? words ?? ""
        if !note.isEmpty { add(.note) }
    }

    var customerNote: String? {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let message = has(.note) && !words.isEmpty ? words : nil
        guard let visits else { return message }
        return [visits.summary(scheduled: has(.when)), message].compactMap { $0 }.joined(separator: "\n\n")
    }

    var noteProblem: String? {
        if let problem = visits?.problem { return problem }
        if visits != nil, note.contains(QuoteVisitTerms.firstVisit) { return "Keep just one set of visit terms." }
        let count = customerNote?.utf16.count ?? 0
        return count > 1000 ? "Shorten the quote note by \(count - 1000) characters." : nil
    }
}

/// Times as the quote routes read and send them.
enum QuoteTime {
    static func date(_ text: String?) -> Date? {
        guard let text else { return nil }
        let fraction = ISO8601DateFormatter()
        fraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fraction.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }

    static func text(_ date: Date) -> String {
        ISO8601DateFormatter().string(from: date)
    }

    /// A day ("2026-12-22") as its middle where the business is, so no time zone moves it to the day before.
    static func day(_ text: String?, in zone: TimeZone) -> Date? {
        guard let text else { return nil }
        guard let day = dayFormatter(zone).date(from: text) else { return date(text) }
        return day.addingTimeInterval(12 * 3600)
    }

    static func dayText(_ date: Date, in zone: TimeZone) -> String {
        dayFormatter(zone).string(from: date)
    }

    private static func dayFormatter(_ zone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.isLenient = false
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    /// "Thu, Dec 10, 9:00 AM to 1:00 PM" where the business is, as the server words it on the quote's card.
    static func words(_ start: Date, minutes: Int?, in zone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let clock = Date.FormatStyle(locale: Locale(identifier: "en_US"), calendar: calendar, timeZone: zone).hour().minute()
        let from = "\(dayWords(start, in: zone)), \(start.formatted(clock))"
        guard let minutes else { return from }
        let end = start.addingTimeInterval(TimeInterval(minutes * 60))
        let day = calendar.isDate(end, inSameDayAs: start) ? "" : "\(dayWords(end, in: zone)), "
        return "\(from) to \(day)\(end.formatted(clock))"
    }

    /// "9:00 AM to 1:00 PM" where the business is; a time that isn't on this day says its own: "Mon, Dec 21, 10:00 PM to
    /// 2:00 AM".
    static func clockWords(_ start: Date, to end: Date, on day: Date, in zone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let clock = Date.FormatStyle(locale: Locale(identifier: "en_US"), calendar: calendar, timeZone: zone).hour().minute()
        func words(_ time: Date) -> String {
            let hour = time.formatted(clock)
            return calendar.isDate(time, inSameDayAs: day) ? hour : "\(dayWords(time, in: zone)), \(hour)"
        }
        return end > start ? "\(words(start)) to \(words(end))" : words(start)
    }

    /// "Thu, Dec 10" where the business is; "Mon, Jan 4, 2027" in another year.
    static func dayWords(_ date: Date, in zone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let day = Date.FormatStyle(locale: Locale(identifier: "en_US"), calendar: calendar, timeZone: zone)
            .weekday(.abbreviated)
            .month(.abbreviated)
            .day()
        return date.formatted(calendar.isDate(date, equalTo: Date(), toGranularity: .year) ? day : day.year())
    }

    /// "Dec 22" where the business is, as "Good until" on the quote's card has it.
    static func lastDayWords(_ date: Date, in zone: TimeZone) -> String {
        date.formatted(Date.FormatStyle(locale: Locale(identifier: "en_US"), timeZone: zone).month(.abbreviated).day())
    }

    /// The usual lengths a job takes, with this one among them.
    static func durations(with duration: Int?) -> [Int] {
        let usual = [30, 60, 90, 120, 180, 240, 360, 480]
        guard let duration, !usual.contains(duration) else { return usual }
        return (usual + [duration]).sorted()
    }

    /// "45 min", "1 hr", "2.5 hr".
    static func length(_ minutes: Int) -> String {
        if minutes < 60 { return "\(minutes) min" }
        if minutes % 60 == 0 { return "\(minutes / 60) hr" }
        return minutes % 30 == 0 ? "\(minutes / 60).5 hr" : "\(minutes / 60) hr \(minutes % 60) min"
    }
}
