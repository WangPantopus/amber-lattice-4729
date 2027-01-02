//
//  NavigationDrawerDestination.swift
//  Pantopus
//
//  The side menu's rows: what each one opens, and when the person sees it.
//  The Home and Business rows are one per screen of the Home or Business
//  picked in the switcher (founder, 2026-12-04), with the web sidebar's
//  rules (`HomeSidebarNavigation`, `workspaceTabs.ts`). Mirrors Android
//  `NavigationDrawerDestination`.
//

import Foundation

/// A semantic destination dispatched when a drawer row is tapped. The host
/// (`HubTabRoot`) maps each onto its existing route; every row opens a built
/// screen.
enum NavigationDrawerDestination: Hashable {
    /// Personal
    /// "To pay": the invoices and requests the person was sent (the received list).
    case toPay
    /// "Orders & receipts": what the person booked, bought, was quoted and paid with businesses.
    case ordersAndReceipts
    /// "My orders": what the person ordered for pickup from businesses' storefronts (Wave D).
    case myOrders
    /// "Rewards": the person's punch cards, while the server keeps any (Phase C1).
    case rewards
    /// What the person has booked, while online booking is on (founder, 2026-12-08).
    case myBookings
    /// The person's own booking page: its link, services, hours and the bookings people made (web's "Scheduling").
    case scheduling
    case myHomes
    case myBusinesses
    case connections
    case mailbox
    case profileAndPrivacy
    case beaconUpdates
    case search
    case discoverNeighbors
    /// The business map, while the server switch `business_map` is on for the person (founder, 2026-12-09).
    case discoverBusinesses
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
    /// "Order, book & shop" (spec 2.1b, 2026-12-20): the doorway to local commerce, as 🔍 and Today's Order & Book open it.
    case orderBookShop
    /// "Marketplace" and "Tasks", the list of open tasks (founder, 2026-12-27), each while its launch key is on.
    case marketplace
    case openTasks
    /// "Tax appeal" (founder, 2026-12-26): whether the county values their home too high, and what to do.
    case taxAppeal
    /// "Post or ask" (spec 2.2): the same "Create or ask" sheet as + on Today and Pulse.
    case postOrAsk
    /// "Ask Pantopus" (founder, 2027-01-01): the assistant's own thread, the one the list of chats opens.
    case askPantopus
    /// "Orders, bookings & rewards" (spec 2.4), on its own first segment.
    case activityHub
    /// Activity's "Crew Days": the person's visits, and the days they asked for.
    case crewDays
    /// "Taken care of" (founder, 2026-12-24): what Pantopus does for the person, while `taken_care_of` is on for them.
    case takenCareOf
    /// "Active now" (spec 2.2): "Orders, bookings & rewards" on Active.
    case activeNow
    case settings
    case helpSupport

    // Home (the active home id is read from `NavigationDrawerContext`)
    case homeProperty
    case homeOverview
    /// "Your home's record": what the county's records and federal maps hold.
    case homeRecord
    case homeTasks
    case homeIssues
    /// The maintenance log (`GET /api/homes/:id/maintenance`), apart from Issues.
    case homeMaintenance
    case homeBills
    case homeMembers
    case homeOwners
    case homeMailbox
    case homePackages
    case homeDocuments
    case homeEmergency
    case homeAccessCodes
    case homeGuestPasses
    case homePets
    case homeCalendar
    case homePolls
    case homeSettings

    /// Business (the active business id is read from `NavigationDrawerContext`)
    case businessOverview
    /// Business Insights, while the server answers in the Wave F shape.
    case businessInsights
    case businessProfileRow
    /// "Your business file" (`business_file`).
    case businessFile
    case businessLocations
    case businessCatalog
    /// The storefront's order queue (Wave D).
    case businessOrders
    /// The punch card the team sets up for its customers (Phase C1).
    case businessPunchCard
    case businessPages
    /// The business's inbox: its conversations and the posts that mention it.
    case businessInbox
    /// Every quote the business sent, by where it stands.
    case businessQuotes
    /// The business's bookings, while online booking is on (founder, 2026-12-08).
    case businessBookings
    /// The booking page, its services and the team's times, for whoever runs its bookings.
    case businessBookingSetup
    case businessPostTask
    /// "People you know": the business's customers.
    case businessCustomers
    case businessReviews
    /// Mail & Offers and the coupon scanner, while `business_mail_campaigns` is on.
    case businessMailOffers
    case businessScanCoupon
    case businessTeam
    /// The Money hub, while one of its switches is on (it gathers invoices, the statement and payouts).
    case businessMoney
    case businessInvoices
    case businessPayments
    /// Who on the team did what.
    case businessActivity
    case businessLegal
    /// The page editor: the profile's fields, publishing and closing the business.
    case businessSettings
    /// Business Mode's "Public page & profile" (R7): editing the page, its custom pages, and the page as people see it.
    case businessPublicPage
    /// Business Mode's "Activity & legal" (R7): who on the team did what, and the legal record.
    case businessActivityLegal

    /// The switcher's "Add a business": the create-a-business flow (also "List your business" with none yet).
    case createBusiness
    /// "Add your home" (My Places with no home yet, spec 2.2): the Add Home flow, as the switcher's "Add a home" starts it.
    case addHome

    /// First-launch scope: false when the row opens a feature hidden for the
    /// first launch. A row serving two cut features needs both switched on.
    var isAvailableAtLaunch: Bool {
        switch self {
        // Launch cut #1 (Beacon) — #2 (Personas) too for the owner's Beacon.
        case .beaconUpdates: LaunchFeatures.beacon
        case .myBeacon: LaunchFeatures.beacon && LaunchFeatures.personas
        // Launch cut #3 (Marketplace).
        case .myListings, .marketplace: LaunchFeatures.marketplace
        // Launch cut #4 (Open gigs): bids, gig offers and open task posting.
        // My Tasks (the gigs you posted) is off in the menu too (founder,
        // 2026-11-17); the home's own Tasks row stays.
        case .openTasks, .myTasks, .myBids, .offersAndBids, .postTask, .businessPostTask: LaunchFeatures.openGigs
        // Launch cuts #6 + #4 + #3: "Discover Neighbors" opens the Discover
        // hub (business, open-task and listing rails), not people search.
        case .discoverNeighbors: LaunchFeatures.businessDirectory && LaunchFeatures.openGigs && LaunchFeatures.marketplace
        // Launch cut #7 (Household extras): bills, package tracking, pets,
        // polls and the home calendar.
        case .homeBills, .homePackages, .homePets, .homePolls, .homeCalendar: LaunchFeatures.householdExtras
        // Launch cut #5 (Public scheduling).
        case .myBookings, .scheduling, .businessBookings, .businessBookingSetup: LaunchFeatures.publicScheduling
        // Launch cut #10 (Mailbox).
        case .mailbox, .homeMailbox: LaunchFeatures.mailbox
        default: true
        }
    }

    /// A row behind a server switch shows only while it is on for the person: "Discover businesses" while
    /// `business_map` is (whatever the build key `business_directory` says).
    @MainActor var isSwitchedOn: Bool {
        switch self {
        case .discoverBusinesses: BusinessMapFlags.shared.isOn
        case .businessMailOffers, .businessScanCoupon: MailCampaignFlags.shared.isOn
        case .rewards: RewardsOffer.shared.isOn
        case .takenCareOf: TakenCareOfFlags.shared.isOn
        default: true
        }
    }

    /// The person may open this row's screen in the Home or Business the menu
    /// is on: the web sidebar's rule for it, read from `access` (nil until the
    /// menu has read it, which shows only the rows every member may open).
    func isAllowed(by access: NavigationDrawerAccess?) -> Bool {
        if let anyOf = Self.homePermissions[self] { return anyOf.contains { access?.home($0) == true } }
        if let anyOf = Self.businessPermissions[self], !anyOf.contains(where: { access?.business($0) == true }) { return false }
        switch self {
        case .homeRecord:
            return access?.hasAccess == true
        // Anyone on the team reads its bookings, as the server answers.
        case .businessBookings:
            return access?.hasAccess == true
        case .businessFile:
            return access?.business("profile.edit") == true && access?.businessFileOn == true
        // The server lists the permission for everyone who has it, the owner included: one without storefronts never
        // does, and the row stays away.
        case .businessOrders:
            return access?.hasAccess == true && access?.permissions.contains("orders.manage") == true
        // The server answered for this member's punch card: one without them refuses, and so does a missing permission.
        case .businessPunchCard:
            return access?.punchCardOn == true
        // Their screens are the Wave F ones.
        case .businessInsights, .businessCustomers:
            return access?.insightsOn == true
        // Money gathers invoices and payouts while it is on; Invoices and Payments give way to it.
        case .businessMoney:
            return access?.business("finance.view") == true && access?.moneyHubOn == true
        case .businessInvoices:
            return access?.business("finance.view") == true && access?.moneyHubOn == false
        case .businessPayments:
            return access.map { $0.hasAccess && $0.isOwner && !$0.moneyHubOn } ?? false
        // Personal rows, the overviews, Home Settings (it offers each member
        // what they may change), and the business rows every member may open.
        default:
            return true
        }
    }

    /// The Home rows a verified member sees while holding any one of these
    /// (the web's `shared && can(…)`).
    private static let homePermissions: [NavigationDrawerDestination: [String]] = [
        .homeProperty: ["home.view"],
        .homeTasks: ["tasks.view"],
        .homeIssues: ["maintenance.view"],
        .homeMaintenance: ["maintenance.view"],
        .homeBills: ["finance.view"],
        .homeMembers: ["members.view"],
        .homeOwners: ["ownership.view"],
        .homeMailbox: ["mailbox.view"],
        .homePackages: ["packages.view"],
        .homeDocuments: ["docs.view"],
        .homeEmergency: ["emergency.view"],
        .homeAccessCodes: ["access.view_wifi", "access.view_codes"],
        .homeGuestPasses: ["members.manage"],
        .homePets: ["home.view"],
        .homeCalendar: ["calendar.view"],
        .homePolls: ["home.view"]
    ]

    /// The Business rows shown for any one of these (the owner holds all).
    private static let businessPermissions: [NavigationDrawerDestination: [String]] = [
        // The inbox's rooms answer only people who may answer for the business. The server lists `inbox.reply` for
        // exactly those (`GET /api/businesses/:id/me`), so the row never opens on a refusal.
        .businessInbox: ["inbox.reply"],
        // Either reads `GET …/quotes`.
        .businessQuotes: ["quotes.manage", "finance.view"],
        .businessBookingSetup: ["bookings.manage"],
        .businessInsights: ["insights.view"],
        .businessCustomers: ["insights.view"],
        .businessReviews: ["reviews.view", "reviews.respond"],
        .businessMailOffers: ["ads.view"],
        // Anyone who serves customers, as the server's scan route takes it.
        .businessScanCoupon: ["ads.view", "finance.view", "inbox.reply"],
        .businessActivity: ["team.manage"],
        // "Activity & legal" (Business Mode, 2026-12-20): shown when either of its two screens may be opened.
        .businessActivityLegal: ["team.manage", "sensitive.view"],
        .businessPostTask: ["gigs.post"],
        .businessTeam: ["team.view"],
        .businessLegal: ["sensitive.view"],
        .businessSettings: ["profile.edit"]
    ]
}
