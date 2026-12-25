//
//  PlaceFormatters.swift
//  Pantopus
//
//  The date and number formatters behind Place's words. Making one is slow and
//  Place formats on every drawing, so each is made once and kept.
//

import Foundation

enum PlaceFormatters {
    static let utc = TimeZone(identifier: "UTC")

    /// "1,240": whole numbers, in the phone's own grouping.
    static let whole: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.locale = .autoupdatingCurrent
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        return formatter
    }()

    /// Safe from any thread: `NSCache` locks itself, and a formatter isn't changed once it is in here.
    private nonisolated(unsafe) static let kept = NSCache<NSString, DateFormatter>()

    /// The formatter for `pattern`, on the phone's clock unless a zone is given. A date as the server writes it
    /// (`fixed`) reads the same whatever region or calendar the phone is set to.
    static func date(_ pattern: String, timeZone: TimeZone? = nil, fixed: Bool = false) -> DateFormatter {
        let key = "\(pattern)|\(timeZone?.identifier ?? "")|\(fixed)" as NSString
        if let formatter = kept.object(forKey: key) { return formatter }
        let formatter = DateFormatter()
        formatter.locale = fixed ? Locale(identifier: "en_US_POSIX") : .autoupdatingCurrent
        formatter.timeZone = timeZone ?? .autoupdatingCurrent
        formatter.dateFormat = pattern
        kept.setObject(formatter, forKey: key)
        return formatter
    }
}
