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

    /// Typed dollars → integer cents, parsed from the text (no floating
    /// point), by the rule the three apps share: trim and drop a leading "$";
    /// `1,234` / `1,234.50` use commas as thousands separators; `12,50` uses
    /// the comma as the decimal point; any other comma is refused; then 1–9
    /// digits with at most two decimals (".50" is "0.50"). Nil for anything else, and for zero.
    /// "12,50" → 1250, "1,234" → 123400, "12,500" → 1250000, "0.1" → 10;
    /// "1,23,4", "12,", "-5", "" and "1.234" are refused.
    static func cents(fromDollars text: String) -> Int? {
        var cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.hasPrefix("$") { cleaned.removeFirst() }
        if cleaned.hasPrefix(".") { cleaned = "0" + cleaned }
        if matches(cleaned, #"^\d{1,3}(,\d{3})+(\.\d{1,2})?$"#) {
            cleaned = cleaned.replacingOccurrences(of: ",", with: "")
        } else if matches(cleaned, #"^\d+,\d{1,2}$"#) {
            cleaned = cleaned.replacingOccurrences(of: ",", with: ".")
        } else if cleaned.contains(",") {
            return nil
        }
        guard matches(cleaned, #"^\d{1,9}(\.\d{0,2})?$"#) else { return nil }
        let parts = cleaned.split(separator: ".", omittingEmptySubsequences: false)
        guard let dollars = parts.first.flatMap({ Int($0) }) else { return nil }
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        let cents = dollars * 100 + (Int(fraction.padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0)
        return cents > 0 ? cents : nil
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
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
        case "paid_at_pickup": "Paid at pickup"
        case "payment_not_recorded": "Payment not recorded"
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
    /// "You brought them · " (mirrors the web's `WAY_WORDS`).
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

    /// "Pantopus · the map" / "You brought them · your invoice": the server's
    /// `way_text`, else the shared words for its `way_in`; with no way known,
    /// who brought them alone. (A bare "You" read as if the customer were the
    /// owner.)
    static func broughtByBadge(broughtBy: String?, wayIn: String?, wayText: String? = nil) -> String {
        [broughtBy == "pantopus" ? "Pantopus" : "You brought them", wayText ?? wayWords(wayIn)]
            .compactMap { $0 }
            .joined(separator: " · ")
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

    /// This month in UTC, `YYYY-MM` — the server's statement months are UTC.
    static func currentMonth(now: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = posix
        formatter.timeZone = TimeZone(identifier: "UTC")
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
