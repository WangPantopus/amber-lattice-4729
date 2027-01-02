//
//  AskedNewTimeWords.swift
//  Pantopus
//
//  What became of a new time a business asked its customer about, in the business's words. Until a yes, the old time
//  stands. Mirrors Android `AskedNewTimeWords` and the website.
//

import SwiftUI

struct AskedNewTimeWords {
    enum Tone {
        case waiting, good, quiet, problem

        var ink: Color {
            switch self {
            case .waiting: Theme.Color.warning
            case .good: Theme.Color.success
            case .quiet: Theme.Color.appTextSecondary
            case .problem: Theme.Color.error
            }
        }

        var fill: Color {
            switch self {
            case .waiting: Theme.Color.warningBg
            case .good: Theme.Color.successBg
            case .quiet: Theme.Color.appSurfaceSunken
            case .problem: Theme.Color.errorBg
            }
        }
    }

    let label: String
    let line: String
    let tone: Tone

    /// Nil for a state this app doesn't know.
    init?(_ asked: AskedNewTimeDTO, startAt: String) {
        let from = MoveDayTime.dayTime(asked.from)
        let to = MoveDayTime.dayTime(asked.to)
        switch asked.state {
        case "asked":
            self.init("Waiting", .waiting, "Asked about \(to). No answer yet, so it stays \(from).")
        case "not_told":
            self.init("Not delivered", .problem, "We couldn\u{2019}t send the question about \(to). It stays \(from).")
        case "agreed":
            self.init("Moved", .good, "Said yes to \(to). It was \(from).")
        case "moved":
            self.init("Moved", .good, "Moved to another time, \(MoveDayTime.dayTime(startAt)). It was \(from).")
        case "kept":
            self.init("Said no", .quiet, "Said no to \(to). It stays \(from).")
        case "taken":
            self.init("Time taken", .problem, "Said yes to \(to), but that time isn\u{2019}t free any more. It stays \(from).")
        case "unanswered":
            self.init("No answer", .problem, "Didn\u{2019}t answer about \(to). It stays \(from).")
        case "canceled":
            self.init("Canceled", .quiet, "This visit was canceled.")
        default:
            return nil
        }
    }

    private init(_ label: String, _ tone: Tone, _ line: String) {
        self.label = label
        self.tone = tone
        self.line = line
    }

    /// The same line in the list of bookings, while the visit is still to come.
    static func line(for booking: BookingDTO) -> String? {
        guard let asked = booking.asked, asked.state != "canceled",
              let startAt = booking.startAt, let start = SchedulingTime.parseUTC(startAt), start > Date() else { return nil }
        return AskedNewTimeWords(asked, startAt: startAt)?.line
    }
}

/// A visit's times as a sentence says them, on the phone's clock.
enum MoveDayTime {
    /// "Mon, Jan 11, 1:00 PM"
    static func dayTime(_ iso: String) -> String {
        text(iso, "EEE, MMM d, h:mm a")
    }

    /// "1:00 PM"
    static func time(_ iso: String) -> String {
        text(iso, "h:mm a")
    }

    /// "Fri, Jan 8"
    static func day(_ date: Date) -> String {
        formatter("EEE, MMM d").string(from: date)
    }

    /// "2027-01-08", for the server.
    static func key(_ date: Date) -> String {
        formatter("yyyy-MM-dd").string(from: date)
    }

    private static func text(_ iso: String, _ format: String) -> String {
        SchedulingTime.parseUTC(iso).map { formatter(format).string(from: $0) } ?? "\u{2014}"
    }

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: BookingsTime.displayTimeZone) ?? .current
        formatter.dateFormat = format
        return formatter
    }
}
