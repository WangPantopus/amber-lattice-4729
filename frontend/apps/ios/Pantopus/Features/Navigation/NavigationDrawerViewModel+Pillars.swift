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

    static var businessSections: [NavigationDrawerSection] {
        [
            NavigationDrawerSection(id: "business", overline: nil, items: [
                item(.barChart3, "Overview", .businessOverview, active: true),
                item(.trendingUp, "Insights", .businessInsights),
                item(.userRound, "Profile", .businessProfileRow),
                item(.fileSearch, "Business file", .businessFile),
                item(.mapPin, "Locations & Hours", .businessLocations),
                item(.tag, "Catalog", .businessCatalog),
                item(.shoppingBag, "Orders", .businessOrders),
                item(.file, "Pages", .businessPages),
                item(.inbox, "Inbox", .businessInbox),
                item(.fileText, "Quotes", .businessQuotes),
                item(.calendarCheck, "Bookings", .businessBookings),
                item(.calendarClock, "Booking setup", .businessBookingSetup),
                item(.plusCircle, "Post Task", .businessPostTask)
            ]),
            NavigationDrawerSection(id: "customers", overline: "Customers", items: [
                item(.usersRound, "People you know", .businessCustomers),
                item(.star, "Reviews", .businessReviews),
                item(.ribbon, "Punch card", .businessPunchCard),
                item(.mail, "Mail & Offers", .businessMailOffers),
                item(.scanLine, "Scan coupon", .businessScanCoupon)
            ]),
            NavigationDrawerSection(id: "manage", overline: "Manage", items: [
                item(.users, "Team", .businessTeam),
                item(.wallet, "Money", .businessMoney),
                item(.receiptText, "Invoices", .businessInvoices),
                item(.creditCard, "Payments", .businessPayments),
                item(.history, "Activity log", .businessActivity)
            ]),
            NavigationDrawerSection(id: "settings", overline: "Settings", items: [
                item(.scale, "Legal", .businessLegal),
                item(.slidersHorizontal, "Settings", .businessSettings)
            ])
        ]
    }
}
