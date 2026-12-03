//
//  BusinessMoneyFormat.swift
//  Pantopus
//
//  Wave A business money — the words and formats the money screens share.
//  Amounts are only ever the server's cents run through the app's currency
//  formatter; typed dollars become integer cents by parsing the text (never
//  through a floating-point value) at the API boundary.
//

import Foundation

enum BusinessMoneyFormat {
    /// `128450` → `"$1,284.50"`, the same shape as the app's invoice
    /// formatter (formatting only; the amount is the server's). Decimal
    /// arithmetic, so a cent never drifts.
    static func money(_ cents: Int) -> String {
        (Decimal(cents) / 100).formatted(
            .currency(code: "USD").locale(Locale(identifier: "en_US")).precision(.fractionLength(2))
        )
    }

    /// `"125.50"` / `"$1,250"` → integer cents, parsed from the text (no
    /// floating point). Nil for anything that isn't a positive amount with at
    /// most two decimals, up to $999,999.99.
    static func cents(fromDollars text: String) -> Int? {
        var cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.hasPrefix("$") { cleaned.removeFirst() }
        let pattern = #"^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?$"#
        guard cleaned.range(of: pattern, options: .regularExpression) != nil else { return nil }
        let parts = cleaned.replacingOccurrences(of: ",", with: "").split(separator: ".")
        guard let first = parts.first, let dollars = Int(first), dollars <= 999_999 else { return nil }
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        let cents = dollars * 100 + (Int(fraction.padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0)
        return cents > 0 ? cents : nil
    }

    // MARK: - Kinds and statuses

    /// The badge on an invoice row.
    static func kindLabel(_ kind: String?) -> String {
        switch kind {
        case "pay_link": "Pay-link"
        case "counter_qr": "Counter QR"
        default: "Invoice"
        }
    }

    static func statusLabel(_ status: String) -> String {
        switch status {
        case "sent": "Sent"
        case "viewed": "Viewed"
        case "paid": "Paid"
        case "void": "Void"
        case "overdue": "Overdue"
        case "refunded": "Refunded"
        case "open": "Open"
        default: status.capitalized
        }
    }

    static func statusVariant(_ status: String) -> StatusChipVariant {
        switch status {
        case "paid": .success
        case "void": .error
        case "overdue": .warning
        case "sent", "viewed", "open": .info
        default: .neutral
        }
    }

    /// The payout state of a payment (mirrors the web's words).
    static func payoutLabel(_ payout: String?) -> String? {
        switch payout {
        case "paid_out": "Paid out"
        case "on_its_way": "On its way"
        case "disputed": "Disputed"
        case "refunded": "Refunded"
        default: nil
        }
    }

    static func payoutVariant(_ payout: String?) -> StatusChipVariant {
        switch payout {
        case "paid_out": .success
        case "on_its_way": .info
        case "disputed": .warning
        default: .neutral
        }
    }

    /// How a customer first found the business, after "Pantopus · " or
    /// "You · " (mirrors the web's `WAY_WORDS`).
    static func wayWords(_ wayIn: String?) -> String? {
        guard let wayIn else { return nil }
        return [
            "map_list": "the map", "plans_you_like": "Plans you like", "today": "Today", "new_here": "New here",
            "friend": "a friend", "assistant": "the assistant", "own_invite": "your invite", "own_link": "your link",
            "follower": "a follower", "come_back": "came back", "business_page": "your page",
            "invoice": "your invoice", "pay_link": "your pay link", "counter_qr": "your counter",
            "booking_link": "your booking link", "directory": "the directory", "package_link": "your package link",
            "task_board": "the task board"
        ][wayIn]
    }

    /// "Pantopus · the map" / "You · your invoice".
    static func broughtByBadge(broughtBy: String?, wayIn: String?) -> String {
        let who = broughtBy == "pantopus" ? "Pantopus" : "You"
        guard let way = wayWords(wayIn) else { return who }
        return "\(who) · \(way)"
    }

    // MARK: - Dates

    private static let posix = Locale(identifier: "en_US_POSIX")

    private static func utcDate(_ raw: String, format: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = posix
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = format
        return formatter.date(from: raw)
    }

    private static func utcString(_ date: Date, format: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = format
        return formatter.string(from: date)
    }

    /// `"2026-12"` → `"December 2026"`.
    static func monthTitle(_ month: String) -> String {
        guard let date = utcDate(month, format: "yyyy-MM") else { return month }
        return utcString(date, format: "LLLL yyyy")
    }

    /// `"2026-11"` → `"Nov 2026"`.
    static func shortMonth(_ month: String?) -> String? {
        guard let month, let date = utcDate(String(month.prefix(7)), format: "yyyy-MM") else { return nil }
        return utcString(date, format: "MMM yyyy")
    }

    /// `"2026-11-06"` → `"Nov 6"`.
    static func shortDay(_ day: String?) -> String? {
        guard let day, let date = utcDate(String(day.prefix(10)), format: "yyyy-MM-dd") else { return nil }
        return utcString(date, format: "MMM d")
    }

    /// The month `by` months from `month` (`"2026-12"`, -1 → `"2026-11"`).
    static func shiftMonth(_ month: String, by offset: Int) -> String {
        guard let date = utcDate(month, format: "yyyy-MM") else { return month }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        let shifted = calendar.date(byAdding: .month, value: offset, to: date) ?? date
        return utcString(shifted, format: "yyyy-MM")
    }

    /// This month on this phone, `YYYY-MM`.
    static func currentMonth(now: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = posix
        formatter.dateFormat = "yyyy-MM"
        return formatter.string(from: now)
    }

    /// A due date picked in the native picker → the `YYYY-MM-DD` the API
    /// takes, in the phone's calendar day.
    static func apiDay(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = posix
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    /// ISO timestamp → "Dec 3, 2:04 PM" in the phone's zone.
    static func dateTime(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = iso.date(from: raw)
        if date == nil {
            iso.formatOptions = [.withInternetDateTime]
            date = iso.date(from: raw)
        }
        guard let date else { return shortDay(raw) }
        return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }
}
