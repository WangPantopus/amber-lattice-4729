//
//  BusinessMode.swift
//  Pantopus
//
//  Business Mode (Navigation & UX Simplification, founder 2026-12-20, spec 3.1–3.3, lead's R5–R7): switching into a
//  business swaps the bottom bar for five task tabs, Home · Orders · Catalog · Money · Customers, each shown only when
//  the person may open at least one of its sections there (the side menu's business rules, `NavigationDrawerAccess`):
//  a counter-only member never sees Money. ☰ stays on all five roots; the side menu becomes "← Back to Personal" and
//  the business's setup rows. Business Mode is remembered on the device and comes back on a cold launch only while the
//  person still has access (R6); while that is read, or on any failure, the app opens in Personal. Violet marks every
//  Business Mode screen, so it is always clear who you act as.
//

import SwiftUI

extension DeepLinkRouter.Destination {
    /// The business whose own link this is (its owner screens, orders, bookings, quotes, inbox, page editor, `?tab=`
    /// sections): it opens in Business Mode for a person with a seat there (`RootTabView.opensInBusinessMode`).
    var businessLinkId: String? {
        switch self {
        case let .businessOwner(id), let .businessOrders(id, _), let .businessDispatch(id, _),
             let .businessTables(id, _), let .businessCrewDay(id, _, _),
             let .businessConversation(id, _), let .businessOwnerSection(id, _, _), let .editBusinessPage(id):
            id
        case let .bookingDetail(_, .business(id)):
            id
        default:
            nil
        }
    }

    var isBusinessLink: Bool {
        businessLinkId != nil
    }

    /// Opens above the tabs (an invitation, the monthly receipt, the persona inboxes, a page to pay or book on) or
    /// nowhere: the tab under it stays the person's.
    var opensOverTabs: Bool {
        switch self {
        case .invite, .joinInvite, .monthlyReceipt, .creatorInbox, .fanInbox, .creatorAudienceMembers,
             .payLink, .counterPay, .bookPage, .bookService, .bookOnce, .manageBooking, .claimReceipt,
             .resetPassword, .verifyEmail, .unknown: true
        default: false
        }
    }
}

/// The business Business Mode is in, and what the person may open there.
public struct BusinessModeState: Equatable {
    let id: String
    var name: String
    /// What the person may open here; nil until read (the bar then shows Home only).
    var access: NavigationDrawerAccess?
    /// The last read of it failed: a tab offers to try again.
    var accessFailed = false
    /// A food business (its categories): Catalog is titled "Menu & Hours", else "Catalog & Services" (R7).
    var sellsFood = false
    /// Its page is published, so "View public page" has one to show; nil when that isn't known.
    var isPublished: Bool?
    var username: String?
    /// Pantopus has verified it: it may send mail (Mail & Offers).
    var isVerified = false

    /// "Share your page link" on an empty Insights, as the dashboard says it: the public page once it is live, else the
    /// app's own address.
    var shareText: String {
        var link = InviteLinks.siteURLString
        if isPublished == true, let username, !username.isEmpty { link = InviteLinks.businessURLString(username: username) }
        return "Check out \(name) on Pantopus \u{2014} \(link)"
    }

    /// Home, then each tab the person may open at least one section of (R5).
    @MainActor
    var barTabs: [RootTab] {
        [.businessHome] + RootTab.businessTabs.dropFirst().filter { tab in
            !(access?.subTabs(of: tab).isEmpty ?? true)
        }
    }
}

/// A sub-tab or screens asked for in a Business Mode tab: a link, a side-menu row, Needs you, Home's buttons.
struct BusinessTabRequest: Equatable {
    let id = UUID()
    /// The business it was asked for; another one's is not followed.
    let businessId: String?
    let tab: RootTab
    var subTab: BusinessSubTab?
    /// Screens pushed on the tab's stack, the last on top.
    var routes: [HubRoute] = []
    /// An order a link named: Orders · Orders opens on it.
    var orderId: String?
    /// Opens on what waits for an answer: Orders' New, Bookings' requests, Quotes' Pending.
    var waiting = false
}

/// A sub-tab inside a Business Mode tab (R7's labels).
enum BusinessSubTab: String, CaseIterable, Hashable {
    /// Orders
    case orders, bookings, crewDays = "crew-days", quotes, inbox
    /// Catalog
    case items, hours, registers
    /// Money (only while the Money hub is off: invoices and payments)
    case money, invoices, payments
    /// Customers
    case customers, reviews, loyalty, insights

    var label: String {
        switch self {
        case .orders: "Orders"
        case .bookings: "Bookings"
        case .crewDays: "Crew Days"
        case .quotes: "Quotes"
        case .inbox: "Inbox"
        case .items: "Items & stock"
        case .hours: "Hours & booking"
        case .registers: "Registers"
        case .money: "Money"
        case .invoices: "Invoices"
        case .payments: "Payments"
        case .customers: "Customers"
        case .reviews: "Reviews"
        case .loyalty: "Loyalty & Offers"
        case .insights: "Insights"
        }
    }

    /// Its icon in the sidebar: the one its row had in the business's side menu.
    var icon: PantopusIcon {
        switch self {
        case .orders: .shoppingBag
        case .bookings: .calendarCheck
        case .crewDays: .truck
        case .quotes: .fileText
        case .inbox: .inbox
        case .items: .tag
        case .hours: .calendarClock
        case .registers: .monitor
        case .money: .wallet
        case .invoices: .receiptText
        case .payments: .creditCard
        case .customers: .usersRound
        case .reviews: .star
        case .loyalty: .ribbon
        case .insights: .trendingUp
        }
    }

    /// The Business Mode tab this sub-tab is in.
    var tab: RootTab {
        switch self {
        case .orders, .bookings, .crewDays, .quotes, .inbox: .businessOrders
        case .items, .hours, .registers: .businessCatalog
        case .money, .invoices, .payments: .businessMoney
        case .customers, .reviews, .loyalty, .insights: .businessCustomers
        }
    }
}

extension RootTab {
    /// Business Mode's five tabs, in order.
    static let businessTabs: [RootTab] = [.businessHome, .businessOrders, .businessCatalog, .businessMoney, .businessCustomers]

    var isBusinessTab: Bool {
        RootTab.businessTabs.contains(self)
    }

    /// The sub-tabs of a Business Mode tab, in order (R7).
    var businessSubTabs: [BusinessSubTab] {
        switch self {
        case .businessOrders: [.orders, .bookings, .crewDays, .quotes, .inbox]
        case .businessCatalog: [.items, .hours, .registers]
        case .businessMoney: [.money, .invoices, .payments]
        case .businessCustomers: [.customers, .reviews, .loyalty, .insights]
        default: []
        }
    }
}

extension NavigationDrawerAccess {
    /// The side-menu rows each sub-tab took over: it shows when the person may open one of them (R5).
    private static let rows: [BusinessSubTab: [NavigationDrawerDestination]] = [
        .orders: [.businessOrders],
        .bookings: [.businessBookings],
        .quotes: [.businessQuotes],
        .inbox: [.businessInbox],
        .items: [.businessCatalog],
        .hours: [.businessLocations, .businessBookingSetup],
        .registers: [.businessCatalog],
        .money: [.businessMoney],
        .invoices: [.businessInvoices],
        .payments: [.businessPayments],
        .customers: [.businessCustomers],
        .reviews: [.businessReviews],
        .loyalty: [.businessPunchCard, .businessMailOffers, .businessScanCoupon],
        .insights: [.businessInsights]
    ]

    /// May open this sub-tab's screen here (the business rows' rules, R5); `nil` access opens nothing beyond Home.
    @MainActor
    func allows(_ subTab: BusinessSubTab) -> Bool {
        // The server lists the registers for whoever may edit the catalog only.
        if subTab == .registers, !business("catalog.edit") { return false }
        // Anyone on the team works a crew's day; the server says what each may do there.
        if subTab == .crewDays { return hasAccess }
        return (Self.rows[subTab] ?? []).contains { destination in
            destination.isAvailableAtLaunch && destination.isSwitchedOn && destination.isAllowed(by: self)
        }
    }

    /// The sub-tabs of `tab` this person may open (R5: a tab shows when at least one does).
    @MainActor
    func subTabs(of tab: RootTab) -> [BusinessSubTab] {
        tab.businessSubTabs.filter(allows)
    }
}

// MARK: - A tab's stack

/// A Business Mode tab's stack, started afresh for another business: a screen left open in one business is never found
/// in the next one's tab.
struct BusinessTabStack: View {
    let tab: RootTab
    let onOpenProfile: @MainActor () -> Void
    let onOpenProfileScreen: @MainActor (YouRoute) -> Void
    @Environment(RootTabModel.self) private var rootTabs

    var body: some View {
        let id = rootTabs.businessMode?.id
        HubTabRoot(mode: .business(tab), businessId: id, onOpenProfile: onOpenProfile, onOpenProfileScreen: onOpenProfileScreen)
            .id(id)
    }
}

// MARK: - The bar's violet

private struct RootTabBarBusinessKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// The bar shows Business Mode's tabs: the selected one in the business violet.
    var rootTabBarBusiness: Bool {
        get { self[RootTabBarBusinessKey.self] }
        set { self[RootTabBarBusinessKey.self] = newValue }
    }
}
