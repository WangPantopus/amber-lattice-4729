//
//  PulseSafetyAlertKind.swift
//  Pantopus
//
//  Alert sub-types for Heads Up posts. Crime and suspicion kinds (theft,
//  vandalism, suspicious, scam) can't be created any more (Pulse S1; the
//  server refuses them with `ALERT_KIND_NOT_ALLOWED`); an existing post's
//  stored kind stays unchanged unless its author selects a supported kind.
//

import Foundation

/// Backend `safetyAlertKind` values a resident may create (contract §1).
public enum PulseSafetyAlertKind: String, CaseIterable, Sendable, Hashable {
    case roadHazard = "road_hazard"
    case powerOutage = "power_outage"
    case weatherDamage = "weather_damage"
    case missingPet = "missing_pet"
    case hazard
    case other

    public var label: String {
        switch self {
        case .roadHazard: "Road hazard"
        case .powerOutage: "Power outage"
        case .weatherDamage: "Weather damage"
        case .missingPet: "Missing pet"
        case .hazard: "Hazard"
        case .other: "Other"
        }
    }

    /// What a stored kind is about, in words; nil for `other` or none, which say nothing. An older stored kind reads in
    /// sentence case, like the known labels ("Crime incident").
    static func words(for stored: String?) -> String? {
        guard let stored = stored?.trimmingCharacters(in: .whitespacesAndNewlines), !stored.isEmpty,
              stored != PulseSafetyAlertKind.other.rawValue else { return nil }
        if let known = PulseSafetyAlertKind(rawValue: stored) { return known.label }
        let words = stored.replacingOccurrences(of: "_", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }
}
