//
//  ClaimRules.swift
//  Pantopus
//
//  The small rules the claim flow shares with the web (fast business onboarding, December 2026): how a week's hours
//  fit the server's seven rows, how a resend wait is said, and when two business names read alike.
//

import Foundation
import SwiftUI

/// The hours Confirm or fix saves. A week holds at most seven rows on the server: one row per opening while they
/// fit; over seven, closed days are left unset; still over, a day with two openings becomes one span from its first
/// opening to its last closing, with both openings in the row's note. Nothing is dropped without saying so.
enum ClaimHours {
    static let maxRows = 7
    static let maxRangesADay = 2

    struct Saved: Equatable {
        let rows: [SetBusinessHoursDayRequest]
        /// Closed days were left unset to fit.
        let closedLeftOut: Bool
        /// Days with two openings were combined into one span each.
        let folded: Bool
    }

    /// The suggested week as openings: each day's open ranges, earliest first, at most two a day.
    static func ranges(from suggested: [BusinessSuggestedHour]) -> [ClaimHoursRange] {
        (0..<7).flatMap { day in
            suggested
                .filter { $0.dayOfWeek == day && !$0.isClosed }
                .compactMap { row -> ClaimHoursRange? in
                    let open = String((row.openTime ?? "").prefix(5))
                    let close = String((row.closeTime ?? "").prefix(5))
                    guard open.count == 5, close.count == 5 else { return nil }
                    return ClaimHoursRange(dayOfWeek: day, openTime: open, closeTime: close)
                }
                .sorted { $0.openTime < $1.openTime }
                .prefix(maxRangesADay)
        }
    }

    static func save(_ ranges: [ClaimHoursRange]) -> Saved {
        let days = (0..<7).map { day in
            ranges.filter { $0.dayOfWeek == day && !$0.openTime.isEmpty && !$0.closeTime.isEmpty }
                .sorted { $0.openTime < $1.openTime }
        }
        let open = { (range: ClaimHoursRange) in
            SetBusinessHoursDayRequest(dayOfWeek: range.dayOfWeek, openTime: range.openTime, closeTime: range.closeTime, isClosed: false)
        }
        let full = days.enumerated().flatMap { day, openings in
            openings.isEmpty
                ? [SetBusinessHoursDayRequest(dayOfWeek: day, openTime: nil, closeTime: nil, isClosed: true)]
                : openings.map(open)
        }
        if full.count <= maxRows { return Saved(rows: full, closedLeftOut: false, folded: false) }
        let openOnly = full.filter { !$0.isClosed }
        if openOnly.count <= maxRows { return Saved(rows: openOnly, closedLeftOut: true, folded: false) }
        let spans = days.compactMap { openings -> SetBusinessHoursDayRequest? in
            guard let first = openings.first else { return nil }
            guard openings.count > 1 else { return open(first) }
            // The earliest opening to the latest closing; a closing at or before its opening is after midnight.
            let latest = openings.max { closesAt($0) < closesAt($1) }?.closeTime ?? first.closeTime
            let both = openings.map { "\($0.openTime)–\($0.closeTime)" }.joined(separator: " and ")
            return SetBusinessHoursDayRequest(
                dayOfWeek: first.dayOfWeek,
                openTime: first.openTime,
                closeTime: latest,
                isClosed: false,
                notes: "Open \(both)"
            )
        }
        return Saved(rows: spans, closedLeftOut: true, folded: true)
    }

    /// Minutes after the day's start an opening closes: "01:00" after a "17:00" opening is 25 hours in.
    static func closesAt(_ range: ClaimHoursRange) -> Int {
        let opens = minutes(range.openTime)
        let closes = minutes(range.closeTime)
        return closes <= opens ? closes + 24 * 60 : closes
    }

    private static func minutes(_ hhmm: String) -> Int {
        let parts = hhmm.split(separator: ":").compactMap { Int($0) }
        return (parts.first ?? 0) * 60 + (parts.count > 1 ? parts[1] : 0)
    }
}

/// When another code may be asked for, as K3 says it.
enum ClaimWait {
    /// "in 0:42", "in 3 hours", "in 5 days".
    static func text(_ seconds: Int) -> String {
        if seconds < 3600 { return "in \(seconds / 60):\(String(format: "%02d", seconds % 60))" }
        if seconds < 48 * 3600 { return "in \(Int((Double(seconds) / 3600).rounded(.up))) hours" }
        return "in \(Int((Double(seconds) / 86400).rounded(.up))) days"
    }

    /// "In 42 seconds", "In 3 minutes", for VoiceOver.
    static func spoken(_ seconds: Int) -> String {
        if seconds < 60 { return "In \(seconds) seconds" }
        if seconds < 3600 { return "In \(Int((Double(seconds) / 60).rounded(.up))) minutes" }
        return text(seconds).prefix(1).uppercased() + text(seconds).dropFirst()
    }

    /// Tries line under the code boxes: counts down after a wrong try.
    static func triesLine(left: Int?) -> String {
        guard let left else {
            return "\(BusinessClaimModel.maxCodeTries) tries. Nothing is claimed until the code matches."
        }
        guard left > 0 else { return "No tries left. Ask for a new code." }
        let count = left == 1 ? "1 try left." : "\(left) tries left."
        return "\(count) Nothing is claimed until the code matches."
    }
}

/// Ticks once a second while a resend countdown is running, emits one final tick right after `until` so the row
/// unlocks cleanly, and then stops so an active button isn't redrawn every second.
struct ClaimCountdownSchedule: TimelineSchedule {
    let until: Date?

    func entries(from startDate: Date, mode _: TimelineScheduleMode) -> Entries {
        // Small margin past `until` so `resendWait(now:)` is guaranteed to reach 0 on the final tick.
        Entries(current: startDate, end: until.map { $0.addingTimeInterval(0.05) })
    }

    struct Entries: Sequence, IteratorProtocol {
        var current: Date
        let end: Date?
        private var finished = false

        init(current: Date, end: Date?) {
            self.current = current
            self.end = end
        }

        mutating func next() -> Date? {
            guard !finished else { return nil }
            guard let end, current < end else {
                finished = true
                return current
            }
            let tick = current
            let nextSecond = current.addingTimeInterval(1)
            current = nextSecond < end ? nextSecond : end
            return tick
        }
    }
}

/// Business names as people read them, for claim mode's "Is that this business?".
enum ClaimNames {
    /// Words that say what kind of company it is, not which one ("Citywide Custom Gutter LLC" is "Citywide Custom Gutter").
    private static let noise: Set<String> = [
        "llc", "inc", "co", "corp", "corporation", "company", "ltd", "the", "and", "of", "pllc", "pc", "lp", "llp", "dba"
    ]

    static func words(_ name: String) -> [String] {
        name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US"))
            .lowercased()
            .replacingOccurrences(of: "&", with: " and ")
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .split(separator: " ")
            .map(String.init)
            .filter { !noise.contains($0) }
    }

    /// Same words in any case and punctuation, one name inside the other, or most words (60%) shared. Only a hint for
    /// asking first: a licence's legal name often differs from the trade name, and the proof is what counts.
    static func readAlike(_ first: String, _ second: String) -> Bool {
        let one = words(first)
        let two = words(second)
        guard !one.isEmpty, !two.isEmpty else { return true }
        let joinedOne = one.joined()
        let joinedTwo = two.joined()
        if joinedOne == joinedTwo || joinedOne.contains(joinedTwo) || joinedTwo.contains(joinedOne) { return true }
        let setOne = Set(one)
        let setTwo = Set(two)
        return Double(setOne.intersection(setTwo).count) / Double(min(setOne.count, setTwo.count)) >= 0.6
    }

    /// A value as compared with another source's: case, spaces and a phone's punctuation don't count.
    static func comparable(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let digits = trimmed.filter(\.isNumber)
        if digits.count >= 7, digits.count == trimmed.filter({ !"()+-. ".contains($0) }).count { return String(digits.suffix(10)) }
        // A website and its bare domain are one value: compare the host alone ("https://www.x.com/home" is "x.com").
        if !trimmed.contains(" "), trimmed.range(of: "^(https?://)?([a-z0-9-]+\\.)+[a-z]{2,}(/.*)?$", options: .regularExpression) != nil {
            let path = trimmed.replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
            let host = path.split(separator: "/").first.map(String.init) ?? trimmed
            return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        }
        return trimmed.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    }
}
