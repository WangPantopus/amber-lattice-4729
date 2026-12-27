//
//  NavigationDrawerViewModel+Pillars.swift
//  Pantopus
//
//  The Home and Business rows: one per screen of the Home or Business picked
//  in the switcher (founder, 2026-12-04), in the web sidebar's order and with
//  its labels. `NavigationDrawerDestination.isAllowed(by:)` leaves out what
//  the person may not open there. Mirrors Android `homeSections` /
//  `businessSections`. And the state under a business's name (spec 3.3).
//

import Foundation

extension NavigationDrawerViewModel {
    // MARK: Home

    static var homeSections: [NavigationDrawerSection] {
        [
            NavigationDrawerSection(id: "home", overline: nil, items: [
                item(.info, "Property Details", .homeProperty),
                item(.barChart3, "Overview", .homeOverview, active: true),
                item(.landmark, "Home Record", .homeRecord),
                item(.checkCircle, "Tasks", .homeTasks),
                item(.wrench, "Issues", .homeIssues),
                item(.hammer, "Maintenance", .homeMaintenance),
                item(.creditCard, "Bills", .homeBills),
                item(.users, "Members", .homeMembers),
                item(.userCheck, "Owners", .homeOwners),
                item(.mail, "Mailbox", .homeMailbox)
            ]),
            NavigationDrawerSection(id: "more", overline: "More", items: [
                item(.package, "Packages", .homePackages),
                item(.fileText, "Documents", .homeDocuments),
                item(.alertTriangle, "Emergency", .homeEmergency),
                item(.keyRound, "Access Codes", .homeAccessCodes),
                item(.ticket, "Guest Passes", .homeGuestPasses),
                item(.pawPrint, "Pets", .homePets),
                item(.calendarDays, "Calendar", .homeCalendar),
                item(.vote, "Polls", .homePolls)
            ]),
            NavigationDrawerSection(id: "settings", overline: "Settings", items: [
                item(.slidersHorizontal, "Home Settings", .homeSettings)
            ])
        ]
    }

    // MARK: Business

    /// The business the menu is on takes orders now, or has paused them.
    var ordersNow: BusinessOrdersNow? {
        guard case let .business(id, _, _) = context else { return nil }
        return ordersByBusiness[id]
    }

    /// The page of the business the menu is on is published; nil while that isn't known.
    var pageIsPublished: Bool? {
        guard case let .business(id, _, _) = context else { return nil }
        return businesses.first { $0.id == id }?.isPublished
    }

    /// Reads whether the business the menu is on takes orders now (the settings its Orders tab reads). A failed read,
    /// or a member who may not see them, leaves the line without it.
    func loadOrdersNow(api: APIClient = .shared) async {
        guard case let .business(id, _, _) = context else { return }
        let read: CommerceSettingsResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.settings(businessId: id), api: api)
        guard !Task.isCancelled else { return }
        ordersByBusiness[id] = read.flatMap { BusinessOrdersNow($0.settings) }
    }

    /// The Home's pages are gone from the screen: its menu goes with them.
    func leaveHome() {
        if case .home = context { pick(.personal) }
    }

    /// Business Mode's menu (spec 3.3, R7): "← Back to Personal" (the view, at the top) and the business's setup; its
    /// daily work is in the five tabs. Post Task is a seventh row under its gates (lead, 2026-12-20).
    static var businessSections: [NavigationDrawerSection] {
        [
            NavigationDrawerSection(id: "business-setup", overline: "Business setup", items: [
                item(.palette, "Public page & profile", .businessPublicPage),
                item(.mapPin, "Locations & hours", .businessLocations),
                item(.shieldCheck, "Licenses & business file", .businessFile),
                item(.users, "Team & permissions", .businessTeam),
                item(.clipboardList, "Activity & legal", .businessActivityLegal),
                item(.slidersHorizontal, "Business settings", .businessSettings),
                item(.plusCircle, "Post Task", .businessPostTask)
            ])
        ]
    }
}
