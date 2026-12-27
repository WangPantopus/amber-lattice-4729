//
//  TimeZoneSearch.swift
//  Pantopus
//
//  Finds a time zone by its id, by the names people use for it ("Pacific Time", "PST") and by the larger US cities whose
//  zone goes by another city's name: Seattle is in America/Los_Angeles.
//

import Foundation

enum TimeZoneSearch {
    private static let cities = [
        "America/Los_Angeles": "Seattle, Portland, San Francisco, San Diego, Las Vegas",
        "America/Chicago": "Dallas, Austin, Houston",
        "America/New_York": "Miami, Boston, Atlanta, Philadelphia, Washington DC D.C."
    ]

    /// Every zone with what it is found by. Read once, by the first search: the names take a moment to make.
    private static let zones: [(identifier: String, foundBy: String)] = SchedulingTime.ianaIdentifiers.map { identifier in
        let zone = TimeZone(identifier: identifier)
        let styles: [TimeZone.NameStyle] = [.generic, .standard, .shortGeneric, .shortStandard, .shortDaylightSaving]
        let names = styles.compactMap { zone?.localizedName(for: $0, locale: .current) }
        let words = [identifier.replacingOccurrences(of: "_", with: " "), cities[identifier]].compactMap(\.self) + names
        return (identifier, words.joined(separator: " "))
    }

    /// The zones every word typed names, `first` before the others.
    static func identifiers(matching typed: String, first: [String], limit: Int = 60) -> [String] {
        let words = SearchWords(typed)
        let found = zones.filter { words.match($0.foundBy) }.map(\.identifier)
        return Array((first.filter(found.contains) + found.filter { !first.contains($0) }).prefix(limit))
    }
}
