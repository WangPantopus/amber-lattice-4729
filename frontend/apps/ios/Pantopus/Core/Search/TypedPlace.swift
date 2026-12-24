//
//  TypedPlace.swift
//  Pantopus
//
//  Words typed over a map that read as a place, for Return to go there instead of asking the map or searching
//  businesses: a street address, a ZIP code, or a town in the list by its exact name. The same on web and Android.
//

import Foundation

struct TypedPlace {
    private enum Kind {
        case address(number: String)
        case zip(String)
        /// Only the list can say: a town's name, or anything else.
        case name(String)
    }

    private let kind: Kind

    init(_ typed: String) {
        let words = Self.words(typed)
        if let first = words.first, words.count == 1, Self.isZip(first) {
            kind = .zip(first)
        } else if let first = words.first, Self.isHouseNumber(first), words.dropFirst().contains(where: Self.isStreetWord) {
            kind = .address(number: first)
        } else {
            kind = .name(words.joined(separator: " "))
        }
    }

    /// "2000 SE 8th Ave" or "98607": never a question for the map, whether or not the list has it.
    var isAddressOrZip: Bool {
        if case .name = kind { false } else { true }
    }

    /// Whether the phone's own place search means this place by a row titled `title` over `subtitle`.
    func isNamed(title: String, subtitle: String) -> Bool {
        let said = Self.words(title)
        switch kind {
        case let .address(number):
            return said.first == number
        case let .zip(zip):
            return said.first == zip || (said.contains(zip) && title.first?.isNumber == false)
        case let .name(name):
            guard !name.isEmpty, Self.isTown(title: title, subtitle: subtitle) else { return false }
            return name == Self.words(title.components(separatedBy: ",")[0]).joined(separator: " ")
                || name == said.joined(separator: " ")
        }
    }

    /// Five digits alone: a ZIP code's own row is an area, not a house.
    static func isZip(_ text: String) -> Bool {
        text.count == 5 && text.allSatisfy(\.isNumber)
    }

    /// "Camas, WA" over "United States", or "Camas" over "WA, United States"; a business has its street there.
    private static func isTown(title: String, subtitle: String) -> Bool {
        guard title.first?.isNumber == false, !subtitle.contains(where: \.isNumber) else { return false }
        let parts = (title + ", " + subtitle).components(separatedBy: ",")
        let state = parts.count > 1 ? parts[1].trimmingCharacters(in: .whitespaces) : ""
        return state.count == 2 && state.allSatisfy(\.isUppercase)
    }

    private static func words(_ text: String) -> [String] {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .split { $0.isWhitespace || $0 == "," || $0 == "." }
            .map(String.init)
    }

    /// "2000", "12b" or "104-20".
    private static func isHouseNumber(_ word: String) -> Bool {
        word.range(of: "^[0-9]+([a-z]|-[0-9]+)?$", options: .regularExpression) != nil
    }

    /// What tells "2000 SE 8th" from "24 hour fitness": a kind of street, a direction, or a numbered street.
    private static func isStreetWord(_ word: String) -> Bool {
        streetWords.contains(word) || word.range(of: "^[0-9]+(st|nd|rd|th)$", options: .regularExpression) != nil
    }

    private static let streetWords: Set<String> = [
        "n", "s", "e", "w", "ne", "nw", "se", "sw", "north", "south", "east", "west", "northeast", "northwest", "southeast",
        "southwest", "st", "street", "ave", "av", "avenue", "rd", "road", "blvd", "boulevard", "dr", "drive", "ln", "lane",
        "ct", "court", "cir", "circle", "pl", "place", "way", "ter", "terrace", "hwy", "highway", "pkwy", "parkway", "loop",
        "trl", "trail", "sq", "square", "aly", "alley", "plz", "plaza", "pike", "row", "run", "path", "broadway"
    ]
}
