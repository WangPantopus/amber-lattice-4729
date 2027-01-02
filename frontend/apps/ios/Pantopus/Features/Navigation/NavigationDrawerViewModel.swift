//
//  NavigationDrawerViewModel.swift
//  Pantopus
//
//  §1C-b — Context-aware navigation drawer (LAUNCHER variant / Option A).
//  Design: docs/design/new/Navigation Drawer - Launcher.html (+ nav-drawer-launcher-frames.jsx)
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
    /// The Personal menu's More group is open (collapsed each time the menu opens; BRIEF R3).
    var isMoreOpen = false
    /// The person helps with, organizes or receives a Support Train now: its row shows in Activity (spec 2.2).
    private(set) var hasActiveSupportTrain = false
    /// The person's Homes and Businesses, for the switcher.
    private(set) var homes: [NavigationDrawerSwitchTarget] = []
    private(set) var businesses: [NavigationDrawerSwitchTarget] = []
    /// A Home of theirs is still being checked, listed or as a claim in review: it is in My Homes, so the row stays.
    private var hasHomeInReview = false
    /// Both lists have been read once (until then the switcher shows no Add rows).
    private(set) var homesLoaded = false
    private(set) var businessesLoaded = false
    /// What the person may open in the Home or Business the menu is on, by
    /// context key (`home:<id>`, `business:<id>`); read when the menu opens.
    var accessByContext: [String: NavigationDrawerAccess] = [:]
    /// Whether each business takes orders now, for the line under its name (spec 3.3); none for one that takes no
    /// orders, that this person may not see it for, or whose read failed.
    var ordersByBusiness: [String: BusinessOrdersNow] = [:]
    /// The signed-in account, whose picked Home or Business is kept on the device.
    private var account: String?
    private let defaults: UserDefaults
    /// This launch stays in Personal; the next one tries the business kept on the device again.
    private var isPersonalForNow = false

    init(context: NavigationDrawerContext, defaults: UserDefaults = .standard) {
        self.context = context
        self.defaults = defaults
        if case let .personal(name) = context { personalName = name }
    }

    /// Personal for this launch only: the kept business was read too late, its read failed, or its own link opened a screen
    /// before the person's businesses were known. A Home the menu is on stays.
    func stayPersonalForNow() {
        isPersonalForNow = true
        if case .business = context { context = .personal(name: personalName) }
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
            if let account { defaults.set(target.id, forKey: "navDrawer.lastBusiness.\(account)") }
        case .addHome, .addBusiness:
            return
        }
        isPersonalForNow = false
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
        hasHomeInReview = false
        homesLoaded = false
        businessesLoaded = false
        accessByContext = [:]
        ordersByBusiness = [:]
        isSwitcherOpen = false
        isMoreOpen = false
        isPersonalForNow = false
        hasActiveSupportTrain = false
        context = .personal(name: personalName)
    }

    /// The menu is on a Home or Business: its key in `accessByContext`.
    var accessKey: String? {
        switch context {
        case .personal: nil
        case let .home(id, _, _): "home:\(id)"
        case let .business(id, _, _): "business:\(id)"
        }
    }

    /// What the person may open where the menu is (nil until read).
    var access: NavigationDrawerAccess? {
        accessKey.flatMap { accessByContext[$0] }
    }
}

// MARK: - Reads

extension NavigationDrawerViewModel {
    /// Reads the person's access in the Home or Business the menu is on, so
    /// its rows follow what they may open there. A failed read keeps what the
    /// menu showed (and answers false); a read overtaken by another pick is dropped.
    @discardableResult
    func loadAccess(api: APIClient = .shared) async -> Bool {
        guard let key = accessKey, account != nil else { return true }
        let read = await NavigationDrawerAccess.read(for: context, api: api)
        guard key == accessKey else { return true }
        guard let read else { return false }
        accessByContext[key] = read
        return true
    }

    /// Reads the person's Homes (the shared store copy, as the Place switcher
    /// does) and Businesses. A failed read keeps what the switcher showed.
    /// Each list shows as soon as its own read is back: a business's link that
    /// opened the app waits for the Businesses only, not for the Homes too.
    func loadSwitchTargets(api: APIClient = .shared) async {
        guard account != nil else { return }
        async let homesRead: Void = loadHomes(api: api)
        async let businessesRead: Void = loadBusinesses(api: api)
        _ = await (homesRead, businessesRead)
    }

    private func loadHomes(api: APIClient) async {
        let store = ScreenStore.store(for: api)
        if !homesLoaded, let copy = store.peek(HomesEndpoints.myHomes(), as: MyHomesResponse.self) {
            homes = Self.homeTargets(copy.value)
        }
        guard let response = try? await HomesStoreReads.myHomes(store: store).value else { return }
        homes = Self.homeTargets(response)
        if homes.isEmpty { hasHomeInReview = await homeInReview(response, store: store) }
        homesLoaded = true
        restoreOrDropContext()
    }

    /// No Home the person can open yet: one may be waiting, on the list or as a claim in review (the shared copy Place's
    /// root reads). When the claims can't be read the row stays My Homes, which says why.
    private func homeInReview(_ response: MyHomesResponse, store: ScreenStore) async -> Bool {
        if PlaceSwitcherViewModel.rows(for: response).contains(where: { $0.kind == .pending }) { return true }
        guard let claims = try? await HomesStoreReads.myClaims(store: store).value.claims else { return true }
        return claims.contains(where: \.isInReview)
    }

    private func loadBusinesses(api: APIClient) async {
        let read: MyBusinessesResponse? = try? await api.request(BusinessesEndpoints.myBusinesses())
        guard let read else { return }
        businesses = Self.businessTargets(read)
        businessesLoaded = true
        restoreOrDropContext()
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

    /// Back on the kept Business after a relaunch, by its current name; one the person no longer has: Personal.
    private func restoreOrDropContext() {
        guard let contextKey, let kept = defaults.string(forKey: contextKey) else { return }
        let parts = kept.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return }
        let (kind, id) = (parts[0], parts[1])
        if kind == "home", homesLoaded {
            // Kept for as long as the Home's pages are open; a launch starts on Personal.
            if case .home = context, let target = homes.first(where: { $0.id == id }) {
                context = .home(id: target.id, title: target.title, subtitle: target.subtitle)
            } else {
                context = .personal(name: personalName)
                defaults.removeObject(forKey: contextKey)
            }
        } else if kind == "business", businessesLoaded {
            if let target = businesses.first(where: { $0.id == id }) {
                guard !isPersonalForNow else { return }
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
        case .personal: personalSections
        case .home: Self.homeSections
        case .business: Self.businessSections
        }
        // Launch cuts: rows into features hidden for the first launch are
        // dropped, and so are rows the person may not open in this Home or
        // Business; a section left without rows goes with them.
        return sections.compactMap { section in
            let shown = section.items.filter { item in
                item.destination.isAvailableAtLaunch && item.destination.isSwitchedOn && item.destination.isAllowed(by: access)
            }
            let items = shown.map { item in
                var counted = item
                if item.destination == .toPay || item.destination == .walletAndPayments { counted.count = toPayCount }
                if item.destination == .activityHub { counted.count = activityCount }
                if item.destination == .takenCareOf { counted.count = TakenCareOfCount.shared.number }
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

    static func item(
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

    /// The Personal menu (Navigation & UX Simplification, founder 2026-12-20, spec 2.2): DO, ACTIVITY and MY PLACES,
    /// with "Active now" above them (the view, only while something is going on) and Settings | Help at the foot.
    /// Every other row it had stays in the collapsed More group (`moreItems`, BRIEF R3), under its own gate.
    private var personalSections: [NavigationDrawerSection] {
        let orders = Self.item(.shoppingBag, "Orders, bookings & rewards", .activityHub)
        var activity = [Self.item(.sparkles, "Taken care of", .takenCareOf), orders, Self.item(.truck, "Crew Days", .crewDays)]
        if hasActiveSupportTrain { activity.append(Self.item(.utensils, "Support Trains", .supportTrains)) }
        let noHomes = homesLoaded && homes.isEmpty && !hasHomeInReview
        let noBusinesses = businessesLoaded && businesses.isEmpty
        return [
            NavigationDrawerSection(id: "do", overline: "Do", items: [
                Self.item(.store, "Order, book & shop", .orderBookShop), Self.item(.tag, "Marketplace", .marketplace),
                Self.item(.briefcase, "Tasks", .openTasks), Self.item(.plusCircle, "Post or ask", .postOrAsk),
                Self.item(.sparkles, "Ask Pantopus", .askPantopus),
                Self.item(.wallet, "Pay & Wallet", .walletAndPayments), .taxAppeal
            ]),
            NavigationDrawerSection(id: "activity", overline: "Activity", items: activity),
            NavigationDrawerSection(id: "my-places", overline: "My Places", items: [
                noHomes ? Self.item(.home, "Add your home", .addHome) : Self.item(.home, "My Homes", .myHomes),
                noBusinesses
                    ? Self.item(.building2, "List your business", .createBusiness)
                    : Self.item(.building2, "My Businesses", .myBusinesses),
                Self.item(.users, "Connections", .connections)
            ])
        ]
    }

    /// "Orders, bookings & rewards"'s badge: pickup orders on their way and punch-card rewards ready (spec 2.2).
    private var activityCount: Int {
        ActiveNowStore.shared.pickups.count + ActiveNowStore.shared.rewardsReady
    }

    /// The rows the new menu places elsewhere (spec 2.2's "Rows removed … and where they live now", the lead's
    /// rulings): the five ledgers and the Wallet (Pay & Wallet, Orders, bookings & rewards), My Homes, My
    /// Businesses and Connections (My Places), Discover businesses (Order, book & shop), the Mailbox and Profile &
    /// Privacy (their tabs; Privacy also in Settings), Settings and Help (the foot).
    private static let placedElsewhere: Set<NavigationDrawerDestination> = [
        .toPay, .myOrders, .rewards, .ordersAndReceipts, .myBookings, .walletAndPayments,
        .myHomes, .myBusinesses, .connections, .discoverBusinesses, .mailbox, .profileAndPrivacy,
        .settings, .helpSupport
    ]

    /// The collapsed More group (BRIEF R3): every Personal row the menu had that it doesn't place elsewhere, in its
    /// old order and under its own gates (Support Trains moves up to Activity while one is going on).
    var moreItems: [NavigationDrawerItem] {
        guard case .personal = context else { return [] }
        return Self.personalRowsBefore.flatMap(\.items).filter { item in
            !Self.placedElsewhere.contains(item.destination)
                && !(item.destination == .supportTrains && hasActiveSupportTrain)
                && item.destination.isAvailableAtLaunch && item.destination.isSwitchedOn
        }
    }

    /// The business the "Open <Business>" chip opens (spec 2.2): the one picked last, else the only one; nil with
    /// none, or with several and none picked yet (the chip then reads "N businesses").
    var chipBusiness: NavigationDrawerSwitchTarget? {
        if let account, let last = defaults.string(forKey: "navDrawer.lastBusiness.\(account)"),
           let business = businesses.first(where: { $0.id == last }) {
            return business
        }
        return businesses.count == 1 ? businesses.first : nil
    }

    /// Reads whether a Support Train is going on for the person (its row moves up to Activity); a failed read keeps
    /// what the menu showed.
    func loadSupportTrains(api: APIClient = .shared) async {
        guard account != nil else { return }
        let ended: Set<String> = ["completed", "cancelled", "canceled", "archived", "ended", "draft", "closed"]
        guard let mine: SupportTrainsListResponse = try? await api.request(SupportTrainsEndpoints.mine()) else { return }
        hasActiveSupportTrain = mine.supportTrains.contains { !ended.contains($0.status ?? "") }
    }

    /// Every Personal row the menu had before December 20, 2026, as it was: More takes from here what the new menu
    /// doesn't place elsewhere (`moreItems`).
    private static var personalRowsBefore: [NavigationDrawerSection] {
        [
            // First, above Manage (founder, 2026-12-03): what the person was asked to pay.
            NavigationDrawerSection(id: "to-pay", overline: nil, items: [
                item(.receiptText, "To pay", .toPay),
                item(.shoppingBag, "My orders", .myOrders),
                item(.gift, "Rewards", .rewards),
                item(.receipt, "Orders & receipts", .ordersAndReceipts),
                item(.calendarCheck, "My bookings", .myBookings)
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
                item(.store, "Discover businesses", .discoverBusinesses),
                item(.compass, "Discover people", .discoverNeighbors)
            ]),
            NavigationDrawerSection(id: "your-stuff", overline: "Your Stuff", items: [
                item(.radio, "My Beacon", .myBeacon),
                item(.tag, "My Listings", .myListings),
                item(.calendarClock, "Scheduling", .scheduling),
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
}
