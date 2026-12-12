//
//  BusinessInsightsFormat.swift
//  Pantopus
//
//  The words and numbers Business Insights and the Owner Home tiles share (Wave F). The server owns every number;
//  these only format them: exact counts with grouping, integer cents through the money screens' Decimal formatter,
//  the server's whole-percent trends as pills, and the server's `YYYY-MM-DD` days as they are given.
//

import Foundation

/// The window an Insights read covers.
public enum BusinessInsightsPeriod: String, CaseIterable, Identifiable, Sendable, Hashable {
    case week = "7d"
    case month = "30d"
    case quarter = "90d"

    public var id: String {
        rawValue
    }

    /// The switcher's label: "7d".
    public var label: String {
        rawValue
    }

    /// "the last 7 days".
    public var phrase: String {
        switch self {
        case .week: "the last 7 days"
        case .month: "the last 30 days"
        case .quarter: "the last 90 days"
        }
    }

    /// "Last 7 days", for a heading.
    public var heading: String {
        switch self {
        case .week: "Last 7 days"
        case .month: "Last 30 days"
        case .quarter: "Last 90 days"
        }
    }

    /// What VoiceOver says for the switcher's segment.
    public var spoken: String {
        switch self {
        case .week: "7 days"
        case .month: "30 days"
        case .quarter: "90 days"
        }
    }
}

/// A trend against the previous window of equal length, as the server gave it (a whole percent). There is no pill
/// when the server sent none (the previous window was empty).
public struct BusinessTrendPill: Sendable, Hashable {
    public enum Direction: Sendable, Hashable { case up, down, flat }

    public let direction: Direction
    /// "24%".
    public let text: String

    public init?(_ trend: Int?) {
        guard let trend else { return nil }
        direction = trend > 0 ? .up : trend < 0 ? .down : .flat
        text = "\(abs(trend))%"
    }

    public init(direction: Direction, text: String) {
        self.direction = direction
        self.text = text
    }

    /// "up 24 percent from the previous 7 days".
    public func spoken(comparedWith period: BusinessInsightsPeriod) -> String {
        let window = "the previous \(period.spoken)"
        switch direction {
        case .up: return "up \(text) from \(window)"
        case .down: return "down \(text) from \(window)"
        case .flat: return "no change from \(window)"
        }
    }
}

enum BusinessInsightsFormat {
    /// `1234` → "1,234": exact, never rounded.
    static func count(_ value: Int) -> String {
        value.formatted(.number.locale(Locale(identifier: "en_US")))
    }

    /// "1 view" / "12 views".
    static func count(_ value: Int, _ singular: String, _ plural: String? = nil) -> String {
        "\(count(value)) \(value == 1 ? singular : plural ?? singular + "s")"
    }

    /// Integer cents, exact: "$4,820" for whole dollars, "$4,820.50" otherwise (no floating point).
    static func money(_ cents: Int) -> String {
        guard cents % 100 == 0 else { return BusinessMoneyFormat.money(cents) }
        return (Decimal(cents) / 100).formatted(
            .currency(code: "USD").locale(Locale(identifier: "en_US")).precision(.fractionLength(0))
        )
    }

    private static let dayParser: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private static let dayLabel: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "MMM d"
        return formatter
    }()

    private static let spokenDay: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "EEEE, MMMM d"
        return formatter
    }()

    /// The server's calendar day `2026-11-13` → "Nov 13". Both sides read the day in UTC, so the label is the day the
    /// server sent, never shifted into the phone's timezone.
    static func day(_ date: String) -> String {
        dayParser.date(from: date).map(dayLabel.string(from:)) ?? date
    }

    /// "Friday, November 13", for VoiceOver.
    static func spokenDay(_ date: String) -> String {
        dayParser.date(from: date).map(spokenDay.string(from:)) ?? date
    }

    /// "Updated 3 min ago" once the numbers are more than a minute old (the server may serve a payload computed a few
    /// minutes earlier while it recomputes; `generated_at` is when it was computed). Nothing while they're fresh.
    static func updated(_ iso: String?, now: Date = Date()) -> String? {
        guard let iso else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return nil }
        let minutes = Int(now.timeIntervalSince(date) / 60)
        guard minutes >= 1 else { return nil }
        if minutes < 60 { return "Updated \(minutes) min ago" }
        let hours = minutes / 60
        return hours < 24 ? "Updated \(hours) hr ago" : "Updated \(date.formatted(date: .abbreviated, time: .shortened))"
    }

    /// The words for where a page view came from, when the server sent none.
    static func sourceLabel(_ source: String) -> String {
        switch source {
        case "business_map": "Business Map"
        case "business_moment": "Business Moments"
        case "pulse_reply": "Pulse replies"
        case "search": "Search"
        case "plan": "Plans"
        case "mail_coupon": "Digital Mail"
        case "direct_link", "public_page": "Direct link"
        default: source.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }
}
