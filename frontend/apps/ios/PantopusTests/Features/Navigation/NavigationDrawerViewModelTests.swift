//
//  NavigationDrawerViewModelTests.swift
//  PantopusTests
//
//  §1C-b — Navigation drawer (LAUNCHER / Option A). Asserts the projection:
//  the kebab-cased slug contract (shared verbatim with Android), the section
//  structure per context, and the `BackToHub` visibility rule.
//

import XCTest
@testable import Pantopus

@MainActor
final class NavigationDrawerViewModelTests: XCTestCase {
    override func setUp() {
        super.setUp()
        // The full drawer: every first-launch cut switched on.
        LaunchFeatures.overrideForTesting = Set(LaunchFeature.allCases)
    }

    override func tearDown() {
        LaunchFeatures.overrideForTesting = nil
        super.tearDown()
    }

    // MARK: Slug contract (drives `navDrawer.item.<slug>`)

    func testSlugKebabCasesLabels() {
        XCTAssertEqual(NavigationDrawerViewModel.slug("My Bids"), "my-bids")
        XCTAssertEqual(NavigationDrawerViewModel.slug("Profile & Privacy"), "profile-and-privacy")
        XCTAssertEqual(NavigationDrawerViewModel.slug("Offers & Bids"), "offers-and-bids")
        XCTAssertEqual(NavigationDrawerViewModel.slug("Wallet & Payments"), "wallet-and-payments")
        XCTAssertEqual(NavigationDrawerViewModel.slug("Help & Support"), "help-and-support")
        XCTAssertEqual(NavigationDrawerViewModel.slug("Locations & Hours"), "locations-and-hours")
        XCTAssertEqual(NavigationDrawerViewModel.slug("Property Details"), "property-details")
    }

    // MARK: Personal context

    func testPersonalSectionsMatchDesign() {
        let vm = NavigationDrawerViewModel(context: .personal(name: "Maria Lopez"))
        XCTAssertEqual(vm.pillar, .personal)
        XCTAssertFalse(vm.showsBackToHub)
        XCTAssertEqual(vm.headerTitle, "Personal")
        XCTAssertEqual(vm.headerSubtitle, "Maria Lopez")
        // Navigation & UX Simplification (2026-12-20, spec 2.2): DO, ACTIVITY and MY PLACES; Settings | Help are the
        // view's foot; every other row is in the collapsed More group.
        XCTAssertEqual(vm.sections.map(\.overline), ["Do", "Activity", "My Places"])

        let slugs = vm.sections.flatMap { $0.items.map(\.slug) }
        XCTAssertEqual(slugs, [
            "order-book-and-shop", "marketplace", "tasks", "post-or-ask", "ask-pantopus", "pay-and-wallet", "tax-appeal",
            "orders-bookings-and-rewards", "crew-days",
            "my-homes", "my-businesses", "connections"
        ])
        XCTAssertEqual(vm.moreItems.map(\.slug), [
            "beacon-updates", "search", "discover-people",
            "my-beacon", "my-listings", "scheduling", "my-pulse", "support-trains", "my-tasks", "my-bids",
            "offers-and-bids", "post-task"
        ])
    }

    // MARK: Home context

    /// Every permission a Home's sections read, for a verified owner.
    private static let homeOwnerPermissions: Set<String> = [
        "home.view", "tasks.view", "maintenance.view", "finance.view", "members.view", "members.manage",
        "ownership.view", "mailbox.view", "packages.view", "docs.view", "sensitive.view", "access.view_codes",
        "calendar.view"
    ]

    func testHomeSectionsAndBackToHub() {
        let vm = NavigationDrawerViewModel(
            context: .home(id: "h1", title: "Maple Street", subtitle: "123 Maple St")
        )
        XCTAssertEqual(vm.pillar, .home)
        XCTAssertTrue(vm.showsBackToHub)
        XCTAssertEqual(vm.headerTitle, "Maple Street")
        XCTAssertEqual(vm.headerSubtitle, "123 Maple St")
        // Until the person's access is read only the rows every member may open show.
        XCTAssertEqual(vm.sections.map(\.overline), [nil, "Settings"])
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, ["overview", "home-settings"])
        XCTAssertEqual(vm.sections.first?.items.first { $0.isActive }?.slug, "overview")

        // A verified owner: a row for every screen of the Home.
        vm.accessByContext["home:h1"] = NavigationDrawerAccess(
            hasAccess: true, isOwner: true, permissions: Self.homeOwnerPermissions, isVerified: true
        )
        XCTAssertEqual(vm.sections.map(\.overline), [nil, "More", "Settings"])
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "property-details", "overview", "home-record", "tasks", "issues", "maintenance", "bills", "members",
            "owners", "mailbox",
            "packages", "documents", "emergency", "access-codes", "guest-passes", "pets", "calendar", "polls",
            "home-settings"
        ])
    }

    func testHomeRowsFollowTheMembersPermissions() {
        let vm = NavigationDrawerViewModel(context: .home(id: "h1", title: "Maple Street", subtitle: ""))
        // A member who may see tasks and documents only.
        vm.accessByContext["home:h1"] = NavigationDrawerAccess(
            hasAccess: true, permissions: ["home.view", "tasks.view", "docs.view"], isVerified: true
        )
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "property-details", "overview", "home-record", "tasks", "documents", "pets", "polls", "home-settings"
        ])
        // The web shows a Home's sections only to a verified member.
        vm.accessByContext["home:h1"] = NavigationDrawerAccess(
            hasAccess: true, permissions: Self.homeOwnerPermissions, isVerified: false
        )
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, ["overview", "home-record", "home-settings"])
        // Launch cut #7 (Household extras) hides bills, packages, pets, calendar and polls.
        LaunchFeatures.overrideForTesting = Set(LaunchFeature.allCases).subtracting([.householdExtras])
        vm.accessByContext["home:h1"] = NavigationDrawerAccess(
            hasAccess: true, isOwner: true, permissions: Self.homeOwnerPermissions, isVerified: true
        )
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "property-details", "overview", "home-record", "tasks", "issues", "maintenance", "members", "owners",
            "mailbox", "documents", "emergency", "access-codes", "guest-passes", "home-settings"
        ])
    }

    // MARK: Business context

    func testBusinessSections() {
        let vm = NavigationDrawerViewModel(
            context: .business(id: "b1", title: "Cortado Coffee", subtitle: "Coffee shop · Downtown")
        )
        XCTAssertEqual(vm.pillar, .business)
        XCTAssertTrue(vm.showsBackToHub)
        // Business Mode's menu (2026-12-20): "← Back to Personal" (the view) and the setup rows; the daily work is in the
        // five tabs. Until the person's access is read: the rows every member may open.
        XCTAssertEqual(vm.sections.map(\.overline), ["Business setup"])
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "public-page-and-profile", "locations-and-hours"
        ])

        // The owner, with the business file on.
        vm.accessByContext["business:b1"] = NavigationDrawerAccess(hasAccess: true, isOwner: true, businessFileOn: true)
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "public-page-and-profile", "locations-and-hours", "licenses-and-business-file", "team-and-permissions",
            "activity-and-legal", "business-settings", "post-task"
        ])

        // The business file off: its row goes.
        vm.accessByContext["business:b1"] = NavigationDrawerAccess(hasAccess: true, isOwner: true, moneyHubOn: true)
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "public-page-and-profile", "locations-and-hours", "team-and-permissions",
            "activity-and-legal", "business-settings", "post-task"
        ])
    }

    func testBusinessRowsFollowTheRole() {
        let vm = NavigationDrawerViewModel(context: .business(id: "b1", title: "Cortado Coffee", subtitle: ""))
        // Staff: the team, no business file, activity, legal or settings (the inbox is Orders · Inbox now).
        vm.accessByContext["business:b1"] = NavigationDrawerAccess(
            hasAccess: true,
            permissions: ["team.view", "gigs.manage", "inbox.reply", "profile.view"],
            moneyHubOn: false,
            businessFileOn: true
        )
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "public-page-and-profile", "locations-and-hours", "team-and-permissions"
        ])
        // A member who may see the legal record gets Activity & legal.
        vm.accessByContext["business:b1"] = NavigationDrawerAccess(
            hasAccess: true, permissions: ["team.view", "sensitive.view", "profile.view"], moneyHubOn: false, businessFileOn: true
        )
        XCTAssertEqual(vm.sections.flatMap { $0.items.map(\.slug) }, [
            "public-page-and-profile", "locations-and-hours", "team-and-permissions", "activity-and-legal"
        ])
    }
}
