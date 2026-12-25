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
    /// A business that sells food (its categories): Business Mode titles its Catalog "Menu & Hours" (R7).
    var sellsFood = false
    /// A business's page is published; nil when the server doesn't say.
    var isPublished: Bool?
    /// A business's own name in its public page's address.
    var username: String?
    /// A business's logo.
    var logo: URL?
    /// Pantopus has verified the business.
    var isVerified = false

    /// A business a link opened before the person's businesses could be read; its name follows with them.
    static func unread(businessId: String) -> NavigationDrawerSwitchTarget {
        NavigationDrawerSwitchTarget(id: businessId, title: "Your business", subtitle: "Business")
    }
}

/// The menu's line under a business's name: it takes orders now, or has paused them. No line for one that doesn't take
/// orders, or can't yet (no way to pay for one), as its public page says it.
enum BusinessOrdersNow: Equatable {
    case open
    case paused

    init?(_ settings: CommerceSettingsDTO) {
        let canPay = settings.payAtPickupEnabled || (settings.prepaidEnabled && settings.payoutReady)
        guard settings.orderingEnabled, canPay else { return nil }
        self = settings.pausedUntil() == nil ? .open : .paused
    }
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
        response.businesses.map { membership in
            let card = BusinessCardModel(membership: membership)
            // "Camas, WA", or "Business" while no place is set (Android's rows read the same).
            let subtitle = card.localityIsPlaceholder || card.locality.isEmpty ? "Business" : card.locality
            return NavigationDrawerSwitchTarget(
                id: card.id,
                title: card.name,
                subtitle: subtitle,
                sellsFood: sellsFood((membership.profile?.categories ?? []) + [membership.profile?.businessType ?? ""]),
                isPublished: membership.profile?.isPublished,
                username: membership.business.username,
                logo: card.logoURL,
                isVerified: card.verified
            )
        }
    }

    private static let foodWords = ["food", "baker", "cafe", "caf\u{00E9}", "coffee", "restaurant", "catering", "pizza", "bistro"]
    private static let foodShops: Set<String> = ["deli", "delis", "delicatessen", "delicatessens"]

    /// Its categories name food it sells, by the words of web and Android. "Deli" counts only as a whole word ("Delivery"
    /// and "Remodeling" hold it too).
    static func sellsFood(_ kinds: [String]) -> Bool {
        kinds.contains { kind in
            let text = kind.lowercased()
            return foodWords.contains(where: text.contains)
                || !foodShops.isDisjoint(with: text.split { !$0.isLetter }.map(String.init))
        }
    }
}
