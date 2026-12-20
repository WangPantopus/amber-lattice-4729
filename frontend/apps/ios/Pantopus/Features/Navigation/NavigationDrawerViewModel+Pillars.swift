//
//  NavigationDrawerViewModel+Pillars.swift
//  Pantopus
//
//  The Home and Business rows: one per screen of the Home or Business picked
//  in the switcher (founder, 2026-12-04), in the web sidebar's order and with
//  its labels. `NavigationDrawerDestination.isAllowed(by:)` leaves out what
//  the person may not open there. Mirrors Android `homeSections` /
//  `businessSections`.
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
