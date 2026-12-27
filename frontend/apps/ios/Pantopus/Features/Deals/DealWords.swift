//
//  DealWords.swift
//  Pantopus
//
//  The words the deal agent's screens hold themselves, from `docs/product/deal-agent/02-pilot-contract.md`, section 15, and
//  the design: the same on iPhone, iPad, Android and the web. Everything else is the server's, shown as it comes.
//

import Foundation

enum DealWords {
    static let unread = "We couldn\u{2019}t load this."
    static let tryAgain = "Try again"
    /// Under "Pantopus can handle 5 at a time. Stop one first."
    static let seeRunning = "See what\u{2019}s running"
    static let gone = "This isn\u{2019}t here any more."
    static let offline = "You\u{2019}re offline. Nothing was sent."
    /// A save that may have happened.
    static let unsure = "I couldn\u{2019}t confirm that. Check before you try again."
    /// It surely didn't go.
    static let notSent = "We couldn\u{2019}t send this. Try again."
    /// The other person answered while something was being written.
    static let newerAnswer = "There\u{2019}s a newer answer. Look at it first."
    /// It ended while something was being written.
    static let nothingSent = "Nothing was sent."

    /// On a deal of a kind this version has no screens for.
    static let newer = "You can pause or stop this one here. To change it or start it again, update Pantopus or open it on the website."
    /// Instructions this version can only show.
    static let elsewhere = "To change these, update Pantopus or open them on the website."

    /// What "Assist me" does; on a price the poster set people make offers.
    static func assist(isOffers: Bool) -> String {
        isOffers ? "I compare offers and draft replies." : "I compare bids and draft replies."
    }

    /// "All four requirements covered": numbers to ten as words.
    static func number(_ count: Int) -> String {
        let words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
        return words.indices.contains(count) ? words[count] : "\(count)"
    }

    /// "\u{2605} 4.9 (28 reviews) · 2 mi", as it is read out.
    static func spoken(rating: String) -> String {
        rating.replacingOccurrences(of: "\u{2605} ", with: "Rated ")
    }

    static func capital(_ text: String) -> String {
        text.prefix(1).uppercased() + text.dropFirst()
    }

    /// What a refused or failed request says to the person: the server's sentence where it wrote one.
    static func words(for error: any Error) -> String {
        guard let error = error as? APIError else { return unsure }
        switch error {
        case let .clientError(_, body): return APIError.friendlyClientMessage(body) ?? unread
        case let .forbidden(message): return message ?? gone
        case .notFound: return gone
        case let .transport(underlying): return isOffline(underlying) ? offline : unsure
        case .server, .retriesExhausted, .decoding, .invalidResponse: return unsure
        case .invalidURL, .unauthorized: return error.errorDescription ?? unread
        }
    }

    /// What a page that couldn't be read says: nothing was sent, so nothing is said of that.
    static func reading(_ error: any Error) -> String {
        guard let error = error as? APIError else { return unread }
        switch error {
        case let .clientError(_, body): return APIError.friendlyClientMessage(body) ?? unread
        case let .forbidden(message): return message ?? gone
        case .notFound: return gone
        case .invalidURL, .unauthorized: return error.errorDescription ?? unread
        case .transport, .server, .retriesExhausted, .decoding, .invalidResponse: return unread
        }
    }

    /// It never left the phone, so nothing can have happened.
    static func isOffline(_ error: URLError) -> Bool {
        [.notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff]
            .contains(error.code)
    }

    /// What a clear no was about: what was sent, or who sent it.
    enum Refused {
        case thing, person
    }

    /// Nil where it isn't known whether anything arrived.
    static func refused(_ error: any Error) -> Refused? {
        switch error as? APIError {
        case .clientError: .thing
        case .forbidden: .person
        default: nil
        }
    }

    /// As much runs as may run at a time: another try can't help, stopping something does.
    static func isFull(_ error: any Error) -> Bool {
        code(of: error) == "DEAL_LIMIT"
    }

    /// The one they have already with the same terms, where that is why it was refused.
    static func existing(_ error: any Error) -> String? {
        guard code(of: error) == "DEAL_EXISTS", case let APIError.clientError(_, body) = error else { return nil }
        return ruleId(in: body)
    }

    /// The instructions a refusal is about.
    static func ruleId(in body: String?) -> String? {
        guard let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["rule_id"] as? String
    }

    /// The server's machine word for a refusal, where it gave one.
    static func code(of error: any Error) -> String? {
        if case let APIError.clientError(_, body) = error { return APIError.code(in: body) }
        return nil
    }
}

/// Money a person types on these screens. What the server says about money is shown in its own words.
enum DealMoney {
    /// "$85", "$72.25".
    static func text(cents: Int) -> String {
        let whole = cents / 100
        let rest = abs(cents % 100)
        let dollars = whole.formatted(.number.locale(Locale(identifier: "en_US")))
        return rest == 0 ? "$\(dollars)" : "$\(dollars)." + String(format: "%02d", rest)
    }

    /// The amount in cents; nil until it is one above 0.
    static func cents(typed: String) -> Int? {
        let plain = typed.filter { $0.isNumber || $0 == "." }
        guard let value = Double(plain), value.isFinite, value > 0, value < 1_000_000 else { return nil }
        return Int((value * 100).rounded())
    }

    /// Only digits and one point, with at most two places after it.
    static func clean(_ typed: String, wholeOnly: Bool = false) -> String {
        var out = ""
        var places: Int?
        // "72,25" where a comma is the decimal mark.
        let mark = Locale.current.decimalSeparator ?? "."
        for character in mark == "." ? typed : typed.replacingOccurrences(of: mark, with: ".") {
            if character.isNumber {
                if let used = places {
                    guard used < 2 else { continue }
                    places = used + 1
                }
                out.append(character)
            } else if character == ".", places == nil, !wholeOnly {
                places = 0
                out.append(character)
            }
        }
        return out
    }

    /// As someone would type it: "85", "72.25".
    static func typed(cents: Int?) -> String {
        guard let cents else { return "" }
        return cents % 100 == 0 ? "\(cents / 100)" : String(format: "%.2f", Double(cents) / 100)
    }
}

/// Times a person picks on these screens, said as the server says them: "Fri · 4 PM", "10–11 AM", "9 AM–noon".
enum DealTimes {
    static func date(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let exact = ISO8601DateFormatter()
        exact.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return exact.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    static func iso(_ date: Date) -> String {
        ISO8601DateFormatter().string(from: date)
    }

    /// "about 1 hour", "about 30 minutes", "about 2.5 hours".
    static func about(hours: Double) -> String? {
        guard hours > 0 else { return nil }
        if hours < 1 { return "about \(Int((hours * 60).rounded())) minutes" }
        let number = hours == hours.rounded() ? "\(Int(hours))" : String(format: "%.1f", hours)
        return "about \(number) \(hours == 1 ? "hour" : "hours")"
    }

    /// "4 PM", "4:30 PM", "noon", "midnight".
    static func hour(_ date: Date, zone: TimeZone = .current) -> String {
        let parts = calendar(zone).dateComponents([.hour, .minute], from: date)
        if parts.minute == 0, parts.hour == 12 { return "noon" }
        if parts.minute == 0, parts.hour == 0 { return "midnight" }
        return said(date, parts.minute == 0 ? "h a" : "h:mm a", zone)
    }

    /// "10–11 AM", "9 AM–noon".
    static func range(_ from: Date, _ to: Date, zone: TimeZone = .current) -> String {
        let (start, end) = (hour(from, zone: zone), hour(to, zone: zone))
        let halves = ["AM", "PM"]
        for half in halves where start.hasSuffix(half) && end.hasSuffix(half) && calendar(zone).isDate(from, inSameDayAs: to) {
            return "\(start.dropLast(3))–\(end)"
        }
        return "\(start)–\(end)"
    }

    /// "Sat"; with its date more than six days away, "Sat, Jan 9".
    static func day(_ date: Date, now: Date = Date(), zone: TimeZone = .current) -> String {
        said(date, isSoon(date, now, zone) ? "EEE" : "EEE, MMM d", zone)
    }

    /// "Saturday", "Saturday, January 9".
    static func longDay(_ date: Date, now: Date = Date(), zone: TimeZone = .current) -> String {
        said(date, isSoon(date, now, zone) ? "EEEE" : "EEEE, MMMM d", zone)
    }

    /// "Fri · 4 PM".
    static func moment(_ date: Date, now: Date = Date(), zone: TimeZone = .current) -> String {
        "\(day(date, now: now, zone: zone)) · \(hour(date, zone: zone))"
    }

    /// "Pacific time", when the clock there says something else than this phone's; nil when they agree.
    static func name(of zone: TimeZone, at date: Date) -> String? {
        guard zone.secondsFromGMT(for: date) != TimeZone.current.secondsFromGMT(for: date) else { return nil }
        return zone.localizedName(for: .generic, locale: Locale(identifier: "en_US"))?.replacingOccurrences(of: " Time", with: " time")
    }

    /// "Times are at the task: Pacific Time." Nil where this device's clock says the same.
    static func note(zone id: String?, place: String = "the task") -> String? {
        guard let zone = id.flatMap(TimeZone.init(identifier:)), zone.secondsFromGMT() != TimeZone.current.secondsFromGMT(),
              let name = zone.localizedName(for: .generic, locale: Locale(identifier: "en_US")) else { return nil }
        return "Times are at \(place): \(name)."
    }

    /// The first time to offer when nobody named one: the start of the task's own time, for as long as the work takes. One that
    /// is open already starts with the next quarter hour that leaves time to send this.
    static func proposed(opens: Date?, closes: Date?, length: TimeInterval) -> (starts: Date, ends: Date) {
        let quarters = (Date().timeIntervalSinceReferenceDate / 900 + 1).rounded(.up)
        let soon = Date(timeIntervalSinceReferenceDate: quarters * 900)
        let nextHour = Calendar.current.nextDate(after: Date(), matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? soon
        let from = opens.map { $0 > Date() ? $0 : soon } ?? nextHour
        return (from, min(from.addingTimeInterval(length), closes ?? .distantFuture))
    }

    static func calendar(_ zone: TimeZone) -> Calendar {
        var calendar = Calendar.current
        calendar.timeZone = zone
        return calendar
    }

    private static func isSoon(_ date: Date, _ now: Date, _ zone: TimeZone) -> Bool {
        let calendar = calendar(zone)
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 99
        return abs(days) <= 6
    }

    private static func said(_ date: Date, _ format: String, _ zone: TimeZone) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = format
        return formatter.string(from: date)
    }
}
