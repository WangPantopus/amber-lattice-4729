//
//  NavigationDrawerSwitcher.swift
//  Pantopus
//
//  What the side menu's switcher lists (founder, 2026-12-03): the person's
//  Homes, as the Place switcher lists them, and every business they have a
//  seat in. Mirrors Android `homeTargets` / `businessTargets`.
//

import Foundation

/// A Home or Business the switcher lists.
struct NavigationDrawerSwitchTarget: Identifiable, Equatable {
    let id: String
    let title: String
    let subtitle: String
}

/// What a tap in the switcher asks the host for.
enum NavigationDrawerSwitchChoice: Equatable {
    case personal
    case home(NavigationDrawerSwitchTarget)
    case business(NavigationDrawerSwitchTarget)
    case addHome
    case addBusiness
}

extension NavigationDrawerViewModel {
    /// The Homes the person can open, as the Place switcher lists them.
    static func homeTargets(_ response: MyHomesResponse) -> [NavigationDrawerSwitchTarget] {
        PlaceSwitcherViewModel.rows(for: response)
            .filter { $0.kind == .home }
            .map { NavigationDrawerSwitchTarget(id: $0.id, title: $0.line1, subtitle: $0.subtitle) }
    }

    /// Every business the person has a seat in, as My Businesses lists them.
    static func businessTargets(_ response: MyBusinessesResponse) -> [NavigationDrawerSwitchTarget] {
        response.businesses.map(BusinessCardModel.init(membership:)).map { card in
            // "Camas, WA", or "Business" while no place is set (Android's rows read the same).
            let subtitle = card.localityIsPlaceholder || card.locality.isEmpty ? "Business" : card.locality
            return NavigationDrawerSwitchTarget(id: card.id, title: card.name, subtitle: subtitle)
        }
    }
}
