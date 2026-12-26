//
//  PlanComposerOptions.swift
//  Pantopus
//
//  The choices the host composer offers (boards H2 to H5, and the study
//  group) and their words: sports, levels, walk kinds, paces, study styles,
//  kids' age bands, and what "extra gear" is called for each sport. The
//  values sent are recorded in the Plans coordination folder (QUESTIONS.md)
//  for the backend to match.
//

import Foundation

/// "How people get in" (H2 to H5).
enum PlanApproval: Hashable {
    case approveEach
    case verifiedAuto
    case anyoneNearby
}

/// The host's home, for "My place".
struct PlanHomeChoice: Hashable, Identifiable {
    let id: String
    var name: String?
    let street: String?
    let city: String?
    let latitude: Double
    let longitude: Double

    /// "Maya's home, 118 Audit Test Way", for someone with more than one.
    var saysWhich: String {
        let parts = [name, street].compactMap(\.self).filter { !$0.isEmpty }
        return parts.first == parts.last ? parts.first ?? city ?? "Your home" : parts.joined(separator: ", ")
    }

    /// The homes the person can host at, as their list has them: the ones they live in or own, else any on the map.
    static func choices(_ list: MyHomesResponse) -> [PlanHomeChoice] {
        let located = list.homes.filter { $0.location != nil }
        let theirs = located.filter(\.showsCopyBeforeRecheck)
        return (theirs.isEmpty ? located : theirs).compactMap { mine in
            mine.location.map { point in
                PlanHomeChoice(
                    id: mine.home.id,
                    name: mine.home.name,
                    street: mine.home.address,
                    city: mine.home.city,
                    latitude: point.latitude,
                    longitude: point.longitude
                )
            }
        }
    }
}

enum PlanComposerOptions {
    /// H4 "Sport".
    static let sports: [(value: String, label: String)] = [
        ("pickleball", "Pickleball"),
        ("basketball", "Basketball"),
        ("soccer", "Soccer"),
        ("tennis", "Tennis"),
        ("volleyball", "Volleyball"),
        ("running", "Running"),
        ("other", "Other")
    ]

    /// H4 "Level".
    static let levels: [(value: String, label: String)] = [
        ("any", "Any level"),
        ("casual", "Casual"),
        ("competitive", "Competitive")
    ]

    /// H5 "Kind".
    static let walkKinds: [(value: String, label: String)] = [
        ("walk", "Walk"),
        ("dog_walk", "Dog walk"),
        ("stroller_walk", "Stroller walk"),
        ("coffee", "Coffee")
    ]

    /// H5 "Pace".
    static let paces: [(value: String, label: String)] = [
        ("easy", "Easy"),
        ("brisk", "Brisk")
    ]

    /// A study group's "How you'll study".
    static let studyStyles: [(value: String, label: String)] = [
        ("quiet", "Quiet study"),
        ("together", "Work through it together")
    ]

    /// "Quiet study", "Work through it together"; nil for a style this build doesn't know.
    static func studyStyleLabel(_ value: String?) -> String? {
        studyStyles.first { $0.value == value }?.label
    }

    static func sportLabel(_ value: String?) -> String {
        sports.first { $0.value == value }?.label ?? "Pickup game"
    }

    static func levelLabel(_ value: String) -> String {
        value == "any" ? "Any level" : levels.first { $0.value == value }?.label ?? value.capitalized
    }

    /// "paddles", "balls", "rackets": what the host has extra of.
    static func gearNoun(_ sport: String?) -> String {
        switch sport {
        case "pickleball": "paddles"
        case "tennis": "rackets"
        case "basketball", "soccer", "volleyball": "balls"
        default: "gear"
        }
    }

    static func ageLabel(_ band: PlanKidsAgeBand) -> String {
        switch band {
        case .under2: "Under 2"
        case .age2to3: "2–3"
        case .age4to5: "4–5"
        case .age6to8: "6–8"
        case .age9to12: "9–12"
        }
    }

    /// "Sam R." from a full display name, as other people will see it.
    static func publicName(_ displayName: String?) -> String {
        let words = (displayName ?? "").split(separator: " ")
        guard let first = words.first else { return "You" }
        guard words.count > 1, let last = words.last?.first else { return String(first) }
        return "\(first) \(last)."
    }
}
