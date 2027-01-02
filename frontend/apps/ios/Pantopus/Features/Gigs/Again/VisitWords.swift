//
//  VisitWords.swift
//  Pantopus
//
//  What a private request for one more visit says at each of its steps, to the one of the two who reads it. The website and
//  Android say the same.
//

import Foundation

/// A start, a length and a price as they read, by the clock where the visit is.
struct VisitTime {
    let terms: VisitTerms
    let zone: TimeZone

    init(_ terms: VisitTerms, zone id: String?) {
        self.terms = terms
        zone = VisitWords.zone(id)
    }

    private var starts: Date? {
        DealTimes.date(terms.start)
    }

    /// "Sat, Jan 16"; "that day" where the answer held no time that can be read.
    var day: String {
        starts.map { DealTimes.day($0, zone: zone) } ?? "that day"
    }

    /// "Saturday"
    var weekday: String {
        starts.map { DealTimes.longDay($0, zone: zone).prefix { $0 != "," } }.map(String.init) ?? "that day"
    }

    /// "9–11 AM"; "9 AM" without a length.
    var hours: String {
        guard let starts else { return "" }
        guard let minutes = terms.minutes else { return DealTimes.hour(starts, zone: zone) }
        return DealTimes.range(starts, starts.addingTimeInterval(Double(minutes) * 60), zone: zone)
    }

    /// "Sat, Jan 16 · 9–11 AM"
    var when: String {
        [day, hours].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var length: String? {
        terms.minutes.map(VisitWords.length)
    }

    var price: String {
        VisitWords.price(terms.price)
    }
}

enum VisitWords {
    static let gone = "This request could not be found."
    static let newer = "Open the latest version of Pantopus to answer this."
    static let samePlace = "Same place as last time"
    static let onlyYou = "Only you were asked. Nobody else can see it."
    static let unsure = "We couldn\u{2019}t confirm that. Send it again: it arrives only once."
    static let nothingBooked = "Nothing was booked."

    /// Why it didn't go, in the server's own sentence where it wrote one. Whatever is sent again arrives only once.
    static func refusal(_ error: any Error) -> String {
        switch error as? APIError {
        case let .clientError(_, body): APIError.friendlyClientMessage(body) ?? unsure
        case let .server(_, body): APIError.friendlyClientMessage(body) ?? unsure
        case let .forbidden(message): message ?? unsure
        case .notFound: gone
        case let .transport(underlying): DealWords.isOffline(underlying) ? DealWords.offline : unsure
        default: unsure
        }
    }

    static func zone(_ id: String?) -> TimeZone {
        id.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    /// "45 minutes", "1 hour", "2 hours 30 minutes".
    static func length(_ minutes: Int) -> String {
        let (hours, rest) = (minutes / 60, minutes % 60)
        let parts = [
            hours == 0 ? nil : "\(hours) \(hours == 1 ? "hour" : "hours")",
            rest == 0 ? nil : "\(rest) minutes"
        ]
        return parts.compactMap(\.self).joined(separator: " ")
    }

    static func price(_ price: Double) -> String {
        price > 0 ? DealMoney.text(cents: Int((price * 100).rounded())) : "Free"
    }

    /// "Sat, Jan 16, 9 AM": a last moment to answer, or the one it ended at.
    static func moment(_ iso: String?, zone: TimeZone) -> String? {
        DealTimes.date(iso).map { "\(DealTimes.day($0, zone: zone)), \(DealTimes.hour($0, zone: zone))" }
    }

    /// "Yard cleanup, $65, done Jan 2"
    @MainActor static func earlier(_ task: VisitEarlierTask) -> String {
        let price = (task.price ?? 0) > 0 ? task.price.map(price) : nil
        let done = RebookRailViewModel.completedLabel(task.doneAt).map { "done \($0)" }
        return [task.title, price, done].compactMap(\.self).joined(separator: ", ")
    }

    /// What the one reading it is told of the other: a helper's reviews, or that a poster's home is verified and how far it is.
    static func about(_ person: VisitPerson) -> String {
        if person.verifiedHome != nil || person.miles != nil {
            let miles = person.miles.map { $0 < 1 ? "less than 1 mi" : "\($0) mi" }
            return [person.verifiedHome == true ? "Verified home" : nil, miles].compactMap(\.self).joined(separator: " · ")
        }
        guard let rating = person.rating else { return "No reviews yet" }
        let count = person.reviews ?? 0
        return "\u{2605} \(String(format: "%.1f", rating)) (\(count) \(count == 1 ? "review" : "reviews"))"
    }

    /// How the time fits the helper's own calendar. Never said to the poster.
    static func fits(_ yourTime: String?) -> String? {
        switch yourTime {
        case "free": "You\u{2019}re free then"
        case "busy": "Your calendar has something then"
        case "unclear": "Check your own calendar"
        default: nil
        }
    }
}

/// Where a request stands: one headline and what follows from it.
struct VisitStanding {
    var title: String
    var line: String?
    var tone = DealCard.Tone.plain

    init(_ title: String, _ line: String? = nil, tone: DealCard.Tone = .plain) {
        self.title = title
        self.line = line
        self.tone = tone
    }
}

extension VisitRequest {
    var zone: TimeZone {
        VisitWords.zone(timeZone)
    }

    var otherName: String {
        other?.name ?? "Someone"
    }

    /// Nobody is booked, and somebody still can be.
    var isWaiting: Bool {
        ["asked", "suggested", "holding", "unpaid"].contains(state)
    }

    /// What the work is made of is read until it is over, also at a step this version doesn't know.
    var showsWork: Bool {
        isWaiting || state == "booked" || !isKnown
    }

    /// A step this version of the app doesn't know: its title and the way to a newer one, and no button.
    var isKnown: Bool {
        isWaiting || ["booked", "declined", "passed", "no_answer", "not_paid", "taken_back", "ended"].contains(state)
    }

    /// The bar at the top.
    var pageTitle: String {
        isHelpers ? "Request from \(otherName)" : "Your request"
    }

    var askedTime: VisitTime {
        VisitTime(asked, zone: timeZone)
    }

    var until: String {
        VisitWords.moment(answerBy, zone: zone) ?? "the visit"
    }

    var standing: VisitStanding {
        guard isKnown else { return VisitStanding(title, VisitWords.newer) }
        return moneyStanding ?? (isHelpers ? helperReads : posterReads)
    }

    private var posterReads: VisitStanding {
        let name = otherName
        switch state {
        case "asked":
            return VisitStanding("Sent to \(name)", "\(name) has until \(until) to answer. Nobody else can see it.", tone: .info)
        case "suggested":
            return VisitStanding("\(name) suggests a change", "Answer by \(until). Nothing is booked until you say yes.", tone: .info)
        case "booked":
            return VisitStanding("\(name) is booked for \((agreed.map { VisitTime($0, zone: timeZone) } ?? askedTime).when)", tone: .good)
        case "declined":
            return VisitStanding("\(name) can\u{2019}t make \(askedTime.day)", declinedLine)
        case "passed":
            let day = change.map { VisitTime($0.terms, zone: timeZone).day } ?? "the change"
            return VisitStanding("You passed on \(day)", "\(name) was told. This request has ended.")
        case "no_answer":
            return endedBy == "poster"
                ? VisitStanding("You didn\u{2019}t answer in time", "\(ended("The suggestion ended")) Nobody is booked.")
                : VisitStanding("\(name) didn\u{2019}t answer in time", "\(ended("Your request ended")) Nobody is booked.")
        case "taken_back":
            return VisitStanding(endedBy == "helper" ? "\(name) took it back" : "You took this request back", VisitWords.nothingBooked)
        default:
            return VisitStanding("This request has ended", VisitWords.nothingBooked)
        }
    }

    private var helperReads: VisitStanding {
        let name = otherName
        switch state {
        case "asked":
            return VisitStanding(VisitWords.onlyYou, "Answer by \(until).", tone: .info)
        case "suggested":
            let day = change.map { VisitTime($0.terms, zone: timeZone).when } ?? "a change"
            return VisitStanding(
                "You suggested \(day)",
                "\(name) has until \(until) to answer. Nothing is booked yet. If \(name) says no, this request ends.",
                tone: .info
            )
        case "booked":
            let time = agreed.map { VisitTime($0, zone: timeZone) } ?? askedTime
            return VisitStanding("You\u{2019}re booked for \(time.when)", tone: .good)
        case "declined":
            return VisitStanding("You said no", "\(name) was told. This request has ended.")
        case "passed":
            return VisitStanding("\(name) said no to your change", "This request has ended. \(VisitWords.nothingBooked)")
        case "no_answer":
            return endedBy == "poster"
                ? VisitStanding("\(name) didn\u{2019}t answer in time", "This request has ended. \(VisitWords.nothingBooked)")
                : VisitStanding("This request has ended", "\(ended("It was open until")) \(name) may have made other plans.")
        case "taken_back":
            return VisitStanding(endedBy == "helper" ? "You took it back" : "\(name) took this request back", VisitWords.nothingBooked)
        default:
            return VisitStanding("This request has ended", VisitWords.nothingBooked)
        }
    }

    /// Why, where the helper said so.
    private var declinedLine: String {
        switch answer?.reason {
        case "busy": "\(otherName) is busy at that time. Nobody is booked."
        case "break": "\(otherName) is taking a break. Nobody is booked."
        default: "Nobody is booked."
        }
    }

    /// "Your request ended Sat, Jan 16, 9 AM."
    private func ended(_ words: String) -> String {
        "\(words)\(VisitWords.moment(endedAt, zone: zone).map { " \($0)" } ?? "")."
    }

    /// "Yes, Sunday works"; where only the length or the price is another, "Yes, that works".
    var yesToChange: String {
        guard let change else { return "Yes" }
        let time = VisitTime(change.terms, zone: timeZone)
        return time.day == askedTime.day ? "Yes, that works" : "Yes, \(time.weekday) works"
    }
}
