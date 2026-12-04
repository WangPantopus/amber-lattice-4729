//
//  NavigationDrawerViewModel.swift
//  Pantopus
//
//  §1C-b — Context-aware navigation drawer (LAUNCHER variant / Option A).
//  Design: docs/design/new/Navigation Drawer - Launcher.html
//          (+ nav-drawer-launcher-frames.jsx)
//
//  The drawer is a thin launcher: its context pill drops down the switcher
//  (founder, 2026-12-03, the original design's "Switcher expanded" frame in
//  docs/design/new/nav-drawer-frames.jsx): Personal, each of the person's
//  Homes and Businesses, then "Add a home" / "Add a business". The body is a flat list of rows that dispatch to existing routes,
//  for the context picked: Personal / Home / Business.
//

import SwiftUI

// MARK: - Context

/// The active hub context the navigation drawer renders for: the one picked
/// in the pill's switcher (Personal until the person picks a Home or Business).
enum NavigationDrawerContext: Equatable {
    case personal(name: String)
    case home(id: String, title: String, subtitle: String)
    case business(id: String, title: String, subtitle: String)
}

/// Identity pillar tint applied to the context header.
enum NavigationDrawerPillar: Equatable {
    case personal
    case home
    case business

    /// Solid pillar colour (Personal sky / Home green / Business violet).
    var tint: Color {
        switch self {
        case .personal: Theme.Color.primary600
        case .home: Theme.Color.home
        case .business: Theme.Color.business
        }
    }

    /// Faint tinted background behind the context pill.
    var tintBackground: Color {
        switch self {
        case .personal: Theme.Color.personalBg
        case .home: Theme.Color.homeBg
        case .business: Theme.Color.businessBg
        }
    }

    var icon: PantopusIcon {
        switch self {
        case .personal: .user
        case .home: .home
        case .business: .building2
        }
    }
}

// MARK: - Destinations

/// A semantic destination dispatched when a drawer row is tapped. The host
/// (`HubTabRoot`) maps each onto its existing route — no new screens are
/// introduced. Destinations with no shipped native route fall back to the
/// `NotYetAvailable` placeholder host-side.
enum NavigationDrawerDestination: Equatable {
    // Personal
    /// "To pay": the invoices and requests the person was sent (the received list).
    case toPay
    case myHomes
    case myBusinesses
    case connections
    case mailbox
    case profileAndPrivacy
    case beaconUpdates
    case search
    case discoverNeighbors
    case myBeacon
    case myListings
    case myPulse
    /// The viewer's Support Trains (the ones they organize, are for, or help on) and Start a Support Train.
    case supportTrains
    case myTasks
    case myBids
    case offersAndBids
    case postTask
    case walletAndPayments
    case settings
    case helpSupport

    // Home (the active home id is read from `NavigationDrawerContext`)
    case homeProperty
    case homeOverview
    case homeTasks
    case homeIssues
    case homeBills
    case homeMembers
    case homeMailbox
    case homePackages
    case homeDocuments
    case homeVendors
    case homeEmergency
    case homeSettings

    // Business (the active business id is read from `NavigationDrawerContext`)
    case businessOverview
    case businessProfileRow
    case businessLocations
    case businessCatalog
    case businessPages
    case businessPostTask
    case businessChat
    case businessTeam
    case businessReviews
    case businessPayments
    case businessSettings

    /// The switcher's "Add a business": the create-a-business flow.
    case createBusiness

    /// First-launch scope: false when the row opens a feature hidden for the
    /// first launch. A row serving two cut features needs both switched on.
    var isAvailableAtLaunch: Bool {
        switch self {
        // Launch cut #1 (Beacon) — #2 (Personas) too for the owner's Beacon.
        case .beaconUpdates: LaunchFeatures.beacon
        case .myBeacon: LaunchFeatures.beacon && LaunchFeatures.personas
        // Launch cut #3 (Marketplace).
        case .myListings: LaunchFeatures.marketplace
        // Launch cut #4 (Open gigs): bids, gig offers and open task posting.
        // My Tasks (the gigs you posted) is off in the menu too (founder,
        // 2026-11-17); the home's own Tasks row stays.
        case .myTasks, .myBids, .offersAndBids, .postTask, .businessPostTask: LaunchFeatures.openGigs
        // Launch cuts #6 + #4 + #3: "Discover Neighbors" opens the Discover
        // hub (business, open-task and listing rails), not people search.
        case .discoverNeighbors: LaunchFeatures.businessDirectory && LaunchFeatures.openGigs && LaunchFeatures.marketplace
        // Launch cut #7 (Household extras): bills and package tracking.
        case .homeBills, .homePackages: LaunchFeatures.householdExtras
        // Launch cut #10 (Mailbox).
        case .mailbox, .homeMailbox: LaunchFeatures.mailbox
        default: true
        }
    }

    /// False for a row whose screen isn't built in the app yet (it would open
    /// "Not yet available"): the menu leaves it out.
    var hasScreen: Bool {
        switch self {
        case .homeVendors, .businessCatalog, .businessChat, .businessReviews, .businessSettings: false
        default: true
        }
    }
}

// MARK: - Switcher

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

// MARK: - Item / Section models

/// A single full-width menu row. `slug` is the kebab-cased label and drives the
/// `navDrawer.item.<slug>` accessibility identifier (the cross-platform tag
/// contract).
struct NavigationDrawerItem: Identifiable, Equatable {
    let slug: String
    let icon: PantopusIcon
    let label: String
    let isActive: Bool
    let destination: NavigationDrawerDestination
    /// The number beside the label ("To pay"'s unpaid requests); nil or 0 shows none.
    var count: Int?

    var id: String {
        slug
    }
}

/// A labelled group of rows. `overline == nil` renders the leading, header-less
/// group used by the Home / Business contexts.
struct NavigationDrawerSection: Identifiable, Equatable {
    let id: String
    let overline: String?
    let items: [NavigationDrawerItem]
}

// MARK: - View model

@Observable
@MainActor
final class NavigationDrawerViewModel {
    private(set) var context: NavigationDrawerContext
    /// Unpaid invoices and requests, beside "To pay" (`ToPayCountStore`).
    var toPayCount = 0
    /// The person's name, for the Personal context.
    private(set) var personalName = ""
    /// The pill's switcher is dropped down (it replaces the rows).
    var isSwitcherOpen = false
    /// The person's Homes and Businesses, for the switcher.
    private(set) var homes: [NavigationDrawerSwitchTarget] = []
    private(set) var businesses: [NavigationDrawerSwitchTarget] = []
    /// Both lists have been read once (until then the switcher shows no Add rows).
    private(set) var homesLoaded = false
    private(set) var businessesLoaded = false
    /// The signed-in account, whose picked Home or Business is kept on the device.
    private var account: String?
    private let defaults: UserDefaults

    init(context: NavigationDrawerContext, defaults: UserDefaults = .standard) {
        self.context = context
        self.defaults = defaults
        if case let .personal(name) = context { personalName = name }
    }

    func updateContext(_ context: NavigationDrawerContext) {
        self.context = context
        if case let .personal(name) = context { personalName = name }
    }

    /// The person's name changed (sign-in, an edit): the Personal pill follows it.
    func updatePersonalName(_ name: String) {
        personalName = name
        if case .personal = context { context = .personal(name: name) }
    }

    // MARK: Switching

    /// Picks a context from the switcher and keeps it for this account, so the
    /// menu opens on it again after a relaunch.
    func pick(_ choice: NavigationDrawerSwitchChoice) {
        isSwitcherOpen = false
        switch choice {
        case .personal:
            context = .personal(name: personalName)
        case let .home(target):
            context = .home(id: target.id, title: target.title, subtitle: target.subtitle)
        case let .business(target):
            context = .business(id: target.id, title: target.title, subtitle: target.subtitle)
        case .addHome, .addBusiness:
            return
        }
        saveContext()
    }

    /// The switcher's rows: is this the context the menu is on?
    func isPicked(_ choice: NavigationDrawerSwitchChoice) -> Bool {
        switch (choice, context) {
        case (.personal, .personal): true
        case let (.home(target), .home(id, _, _)): target.id == id
        case let (.business(target), .business(id, _, _)): target.id == id
        default: false
        }
    }

    /// The account signed in (or out): its kept context comes back once its
    /// Homes and Businesses are read.
    func signedIn(account: String?) {
        guard account != self.account else { return }
        self.account = account
        homes = []
        businesses = []
        homesLoaded = false
        businessesLoaded = false
        isSwitcherOpen = false
        context = .personal(name: personalName)
    }

    /// Reads the person's Homes (the shared store copy, as the Place switcher
    /// does) and Businesses. A failed read keeps what the switcher showed.
    func loadSwitchTargets(api: APIClient = .shared) async {
        guard account != nil else { return }
        let store = ScreenStore.store(for: api)
        if !homesLoaded, let copy = store.peek(HomesEndpoints.myHomes(), as: MyHomesResponse.self) {
            homes = Self.homeTargets(copy.value)
        }
        async let homesRead = try? HomesStoreReads.myHomes(store: store).value
        async let businessesRead: MyBusinessesResponse? = try? api.request(BusinessesEndpoints.myBusinesses())
        if let response = await homesRead {
            homes = Self.homeTargets(response)
            homesLoaded = true
        }
        if let response = await businessesRead {
            businesses = Self.businessTargets(response)
            businessesLoaded = true
        }
        restoreOrDropContext()
    }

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

    private var contextKey: String? {
        account.map { "navDrawer.context.\($0)" }
    }

    private func saveContext() {
        guard let contextKey else { return }
        switch context {
        case .personal: defaults.removeObject(forKey: contextKey)
        case let .home(id, _, _): defaults.set("home:\(id)", forKey: contextKey)
        case let .business(id, _, _): defaults.set("business:\(id)", forKey: contextKey)
        }
    }

    /// Back on the kept Home or Business after a relaunch, with its current
    /// name; one the person no longer has goes back to Personal.
    private func restoreOrDropContext() {
        guard let contextKey, let kept = defaults.string(forKey: contextKey) else { return }
        let parts = kept.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return }
        let (kind, id) = (parts[0], parts[1])
        if kind == "home", homesLoaded {
            if let target = homes.first(where: { $0.id == id }) {
                context = .home(id: target.id, title: target.title, subtitle: target.subtitle)
            } else {
                context = .personal(name: personalName)
                defaults.removeObject(forKey: contextKey)
            }
        } else if kind == "business", businessesLoaded {
            if let target = businesses.first(where: { $0.id == id }) {
                context = .business(id: target.id, title: target.title, subtitle: target.subtitle)
            } else {
                context = .personal(name: personalName)
                defaults.removeObject(forKey: contextKey)
            }
        }
    }

    var pillar: NavigationDrawerPillar {
        switch context {
        case .personal: .personal
        case .home: .home
        case .business: .business
        }
    }

    var headerTitle: String {
        switch context {
        case .personal: "Personal"
        case let .home(_, title, _): title
        case let .business(_, title, _): title
        }
    }

    var headerSubtitle: String {
        switch context {
        case let .personal(name):
            name.isEmpty ? "You" : name
        case let .home(_, _, subtitle): subtitle
        case let .business(_, _, subtitle): subtitle
        }
    }

    /// `BackToHub` only renders for the Home / Business contexts.
    var showsBackToHub: Bool {
        switch context {
        case .personal: false
        case .home, .business: true
        }
    }

    var sections: [NavigationDrawerSection] {
        let sections = switch context {
        case .personal: Self.personalSections
        case .home: Self.homeSections
        case .business: Self.businessSections
        }
        // Launch cuts: rows into features hidden for the first launch are
        // dropped, and a section left without rows goes with them.
        return sections.compactMap { section in
            let items = section.items.filter { $0.destination.isAvailableAtLaunch && $0.destination.hasScreen }.map { item in
                var counted = item
                if item.destination == .toPay { counted.count = toPayCount }
                return counted
            }
            guard !items.isEmpty else { return nil }
            return NavigationDrawerSection(id: section.id, overline: section.overline, items: items)
        }
    }

    /// Kebab-cases a label into the `navDrawer.item.<slug>` suffix. Mirrors the
    /// Android `navDrawerSlug` helper verbatim so the tag contract matches.
    static func slug(_ label: String) -> String {
        label
            .replacingOccurrences(of: "&", with: "and")
            .lowercased()
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: "-")
    }

    private static func item(
        _ icon: PantopusIcon,
        _ label: String,
        _ destination: NavigationDrawerDestination,
        active: Bool = false
    ) -> NavigationDrawerItem {
        NavigationDrawerItem(
            slug: slug(label),
            icon: icon,
            label: label,
            isActive: active,
            destination: destination
        )
    }

    // MARK: Personal

    private static var personalSections: [NavigationDrawerSection] {
        [
            // First, above Manage (founder, 2026-12-03): what the person was asked to pay.
            NavigationDrawerSection(id: "to-pay", overline: nil, items: [
                item(.receiptText, "To pay", .toPay)
            ]),
            NavigationDrawerSection(id: "manage", overline: "Manage", items: [
                item(.home, "My Homes", .myHomes),
                item(.building2, "My Businesses", .myBusinesses),
                item(.users, "Connections", .connections),
                item(.mail, "Mailbox", .mailbox),
                item(.shield, "Profile & Privacy", .profileAndPrivacy)
            ]),
            NavigationDrawerSection(id: "discover", overline: "Discover", items: [
                item(.rss, "Beacon Updates", .beaconUpdates),
                item(.search, "Search", .search),
                item(.compass, "Discover people", .discoverNeighbors)
            ]),
            NavigationDrawerSection(id: "your-stuff", overline: "Your Stuff", items: [
                item(.radio, "My Beacon", .myBeacon),
                item(.tag, "My Listings", .myListings),
                item(.fileText, "My Pulse", .myPulse),
                item(.utensils, "Support Trains", .supportTrains),
                item(.listChecks, "My Tasks", .myTasks),
                item(.hand, "My Bids", .myBids),
                item(.gavel, "Offers & Bids", .offersAndBids),
                item(.plusCircle, "Post Task", .postTask),
                item(.creditCard, "Wallet & Payments", .walletAndPayments)
            ]),
            NavigationDrawerSection(id: "settings", overline: "Settings", items: [
                item(.slidersHorizontal, "Settings", .settings),
                item(.helpCircle, "Help & Support", .helpSupport)
            ])
        ]
    }

    // MARK: Home

    private static var homeSections: [NavigationDrawerSection] {
        [
            NavigationDrawerSection(id: "home", overline: nil, items: [
                item(.info, "Property Details", .homeProperty),
                item(.barChart3, "Overview", .homeOverview, active: true),
                item(.checkCircle, "Tasks", .homeTasks),
                item(.wrench, "Issues", .homeIssues),
                item(.creditCard, "Bills", .homeBills),
                item(.users, "Members", .homeMembers),
                item(.mail, "Mailbox", .homeMailbox)
            ]),
            NavigationDrawerSection(id: "more", overline: "More", items: [
                item(.package, "Packages", .homePackages),
                item(.fileText, "Documents", .homeDocuments),
                item(.hammer, "Vendors", .homeVendors),
                item(.alertTriangle, "Emergency", .homeEmergency)
            ]),
            NavigationDrawerSection(id: "settings", overline: "Settings", items: [
                item(.slidersHorizontal, "Home Settings", .homeSettings)
            ])
        ]
    }

    // MARK: Business

    private static var businessSections: [NavigationDrawerSection] {
        [
            NavigationDrawerSection(id: "business", overline: nil, items: [
                item(.barChart3, "Overview", .businessOverview, active: true),
                item(.userRound, "Profile", .businessProfileRow),
                item(.mapPin, "Locations & Hours", .businessLocations),
                item(.tag, "Catalog", .businessCatalog),
                item(.file, "Pages", .businessPages),
                item(.plusCircle, "Post Task", .businessPostTask),
                item(.messageSquare, "Business Chat", .businessChat)
            ]),
            NavigationDrawerSection(id: "manage", overline: "Manage", items: [
                item(.users, "Team", .businessTeam),
                item(.star, "Reviews", .businessReviews),
                item(.creditCard, "Payments", .businessPayments)
            ]),
            NavigationDrawerSection(id: "settings", overline: "Settings", items: [
                item(.slidersHorizontal, "Settings", .businessSettings)
            ])
        ]
    }
}
