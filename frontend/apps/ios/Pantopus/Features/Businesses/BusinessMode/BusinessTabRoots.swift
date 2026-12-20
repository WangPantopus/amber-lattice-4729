//
//  BusinessTabRoots.swift
//  Pantopus
//
//  Business Mode's tab contents (spec 3.2, R5–R7): Orders · Bookings · Quotes · Inbox, Items & stock · Hours &
//  booking · Registers, the Money hub (or Invoices · Payments while it is off), Customers · Reviews · Loyalty & Offers
//  · Insights, and the setup rows that gather screens. Each sub-tab is the screen its side-menu row opened before.
//

import SwiftUI

// MARK: - Each tab's content

/// Orders · Bookings · Quotes · Inbox.
struct BusinessOrdersTabRoot: View {
    let context: BusinessTabContext

    var body: some View {
        BusinessSubTabHub(tab: .businessOrders, title: "Orders", context: context) { sub in
            switch sub {
            case .orders:
                BusinessOrdersView(
                    businessId: context.businessId,
                    orderId: context.orderId,
                    onBack: {},
                    onOpenPayments: { context.push(.businessPaymentsOwner(businessId: context.businessId)) },
                    embedded: true
                )
            case .bookings:
                BookingsInboxView(
                    viewModel: BookingsInboxViewModel(
                        owner: .business(id: context.businessId),
                        push: { context.push(.scheduling($0)) },
                        actions: BookingActions(owner: .business(id: context.businessId))
                    ),
                    embedded: true
                )
            case .quotes:
                BusinessQuotesListView(
                    businessId: context.businessId,
                    onOpenChat: { context.push(.chatConversation($0)) },
                    onOpenRequest: { id in context.push(.dispatchDetail(id: id, businessId: context.businessId)) }
                )
            case .inbox:
                BusinessInboxView(
                    businessId: context.businessId,
                    onBack: {},
                    onOpenRoom: { roomId, name, _ in context.push(.chatConversation(Self.room(roomId, name, context.businessId))) },
                    onOpenPost: { context.push(.pulsePost(postId: $0)) },
                    embedded: true
                )
            default:
                EmptyView()
            }
        }
    }

    static func room(_ roomId: String, _ name: String, _ businessId: String) -> InboxConversationDestination {
        InboxConversationDestination(
            mode: .room(id: roomId),
            displayName: name,
            initials: String(name.split(separator: " ").prefix(2).compactMap(\.first)).uppercased(),
            identityKind: nil,
            verified: false,
            asBusinessUserId: businessId
        )
    }
}

/// Items & stock · Hours & booking · Registers, titled for what the business sells (R7).
struct BusinessCatalogTabRoot: View {
    let context: BusinessTabContext
    /// "Menu & Hours" for a food business, "Catalog & Services" otherwise.
    let title: String
    @State private var registers: PosConnectionsModel?

    var body: some View {
        BusinessSubTabHub(tab: .businessCatalog, title: title, context: context) { sub in
            switch sub {
            case .items:
                BusinessCatalogView(
                    businessId: context.businessId,
                    onBack: {},
                    onOpenLocations: { context.push(.businessLocations(businessId: context.businessId)) },
                    onOpenPayments: { context.push(.businessPaymentsOwner(businessId: context.businessId)) },
                    embedded: true
                )
            case .hours:
                hours
            case .registers:
                ScrollView {
                    if let registers {
                        PosConnectionsPanel(model: registers) {
                            context.push(.businessPaymentsOwner(businessId: context.businessId))
                        }
                        .padding(Spacing.s4)
                    }
                }
                .task {
                    if registers == nil { registers = PosConnectionsModel(businessId: context.businessId) }
                    await registers?.load()
                }
            default:
                EmptyView()
            }
        }
    }

    /// Locations & hours, and the booking setup for whoever runs bookings.
    private var hours: some View {
        VStack(spacing: Spacing.s0) {
            if NavigationDrawerDestination.businessBookingSetup.isAvailableAtLaunch,
               NavigationDrawerDestination.businessBookingSetup.isAllowed(by: context.access) {
                Button {
                    context.push(.scheduling(.hub(owner: .business(id: context.businessId))))
                } label: {
                    HStack(spacing: Spacing.s3) {
                        Icon(.calendarClock, size: 18, color: Theme.Color.business)
                        Text("Booking setup")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
                .accessibilityIdentifier("business.catalog.bookingSetup")
            }
            BusinessLocationsView(businessId: context.businessId)
        }
    }
}

/// The Money hub while it is on; Invoices · Payments while it is off (R5).
struct BusinessMoneyTabRoot: View {
    let context: BusinessTabContext

    var body: some View {
        BusinessSubTabHub(tab: .businessMoney, title: "Money", context: context) { sub in
            switch sub {
            case .money:
                BusinessMoneyView(
                    businessId: context.businessId,
                    onOpenInvoices: { context.push(.businessInvoicesOwner(businessId: context.businessId)) },
                    onOpenStatement: { context.push(.businessStatement(businessId: context.businessId)) },
                    onOpenCustomers: { context.push(.businessCustomers(businessId: context.businessId, filter: "all")) },
                    onOpenPayouts: { context.push(.businessPaymentsOwner(businessId: context.businessId)) }
                )
            case .invoices:
                BusinessInvoicesView(businessId: context.businessId) {
                    context.push(.businessPaymentsOwner(businessId: context.businessId))
                }
            case .payments:
                BusinessPaymentsView(businessId: context.businessId)
            default:
                EmptyView()
            }
        }
    }
}

/// Customers · Reviews · Loyalty & Offers · Insights.
struct BusinessCustomersTabRoot: View {
    let context: BusinessTabContext

    var body: some View {
        BusinessSubTabHub(tab: .businessCustomers, title: "Customers", context: context) { sub in
            switch sub {
            case .customers:
                BusinessCustomersView(
                    businessId: context.businessId,
                    onOpenPayouts: { context.push(.businessPaymentsOwner(businessId: context.businessId)) },
                    onOpenChat: { context.push(.chatConversation($0)) }
                )
            case .reviews:
                links([
                    BusinessLink(
                        icon: .star,
                        title: "Reviews and replies",
                        line: "Read every review and reply as the business",
                        identifier: "reviews",
                        route: .businessOwnerAt(businessId: context.businessId, opening: .reviews)
                    )
                ])
            case .loyalty:
                links(loyaltyLinks)
            case .insights:
                BusinessInsightsView(
                    businessId: context.businessId,
                    onBack: {},
                    onOpenCustomers: { context.push(.businessCustomers(businessId: context.businessId, filter: "all")) },
                    embedded: true
                )
            default:
                EmptyView()
            }
        }
    }

    /// Punch card, Mail & Offers and Scan coupon, each where the person may open it.
    private var loyaltyLinks: [BusinessLink] {
        let id = context.businessId
        var rows: [BusinessLink] = []
        if NavigationDrawerDestination.businessPunchCard.isAllowed(by: context.access) {
            rows.append(BusinessLink(
                icon: .ribbon,
                title: "Punch card",
                line: "Set up and follow your punch card",
                identifier: "punchCard",
                route: .businessPunchCard(businessId: id)
            ))
        }
        if NavigationDrawerDestination.businessMailOffers.isSwitchedOn,
           NavigationDrawerDestination.businessMailOffers.isAllowed(by: context.access) {
            rows.append(BusinessLink(
                icon: .mail,
                title: "Mail & Offers",
                line: "Send an offer to homes near you",
                identifier: "mailOffers",
                route: .businessOwnerAt(businessId: id, opening: .mailOffers)
            ))
        }
        if NavigationDrawerDestination.businessScanCoupon.isSwitchedOn,
           NavigationDrawerDestination.businessScanCoupon.isAllowed(by: context.access) {
            rows.append(BusinessLink(
                icon: .scanLine,
                title: "Scan coupon",
                line: "Check a customer's coupon at the counter",
                identifier: "scanCoupon",
                route: .businessOwnerAt(businessId: id, opening: .scanCoupon)
            ))
        }
        return rows
    }

    private func links(_ rows: [BusinessLink]) -> some View {
        ScrollView {
            VStack(spacing: Spacing.s2) {
                ForEach(rows) { row in
                    Button { context.push(row.route) } label: {
                        HStack(spacing: Spacing.s3) {
                            Icon(row.icon, size: 18, strokeWidth: 2.2, color: Theme.Color.business)
                                .frame(width: 36, height: 36)
                                .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title)
                                    .scaledFont(15, weight: .semibold)
                                    .foregroundStyle(Theme.Color.appText)
                                Text(row.line)
                                    .scaledFont(12.5)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            Spacer(minLength: Spacing.s2)
                            Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                        }
                        .padding(Spacing.s3)
                        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityIdentifier("business.customers.\(row.identifier)")
                }
            }
            .padding(Spacing.s4)
        }
    }
}

/// A row that opens one of the business's screens.
struct BusinessLink: Identifiable {
    let icon: PantopusIcon
    let title: String
    let line: String
    let identifier: String
    let route: HubRoute

    var id: String {
        identifier
    }
}

// MARK: - Setup rows with more than one screen

/// Business Mode's setup rows that gather screens (R7).
public enum BusinessSetupKind: String, Hashable, Sendable {
    /// "Public page & profile": edit the page, its custom pages, and the page as people see it.
    case publicPage
    /// "Activity & legal": who on the team did what, and the legal record.
    case activityLegal

    var title: String {
        switch self {
        case .publicPage: "Public page & profile"
        case .activityLegal: "Activity & legal"
        }
    }
}

/// The screens behind one of those rows, each where the person may open it.
struct BusinessSetupHubView: View {
    let kind: BusinessSetupKind
    let businessId: String
    let push: @MainActor @Sendable (HubRoute) -> Void
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    private var access: NavigationDrawerAccess? {
        rootTabs?.businessMode?.id == businessId ? rootTabs?.businessMode?.access : nil
    }

    private var rows: [BusinessLink] {
        switch kind {
        case .publicPage:
            var rows: [BusinessLink] = []
            if access?.business("profile.edit") == true {
                rows.append(BusinessLink(
                    icon: .pencil,
                    title: "Edit your page",
                    line: "Profile, cover, about and hours",
                    identifier: "editPage",
                    route: .editBusinessPage(businessId: businessId)
                ))
            }
            rows.append(BusinessLink(
                icon: .file,
                title: "Custom pages",
                line: "Page blocks people can open",
                identifier: "pages",
                route: .businessPages(businessId: businessId)
            ))
            rows.append(BusinessLink(
                icon: .externalLink,
                title: "View public page",
                line: "Your page as people see it",
                identifier: "publicPage",
                route: .businessProfile(businessId: businessId)
            ))
            return rows
        case .activityLegal:
            var rows: [BusinessLink] = []
            if NavigationDrawerDestination.businessActivity.isAllowed(by: access) {
                rows.append(BusinessLink(
                    icon: .history,
                    title: "Activity log",
                    line: "Who on the team did what",
                    identifier: "activity",
                    route: .businessActivity(businessId: businessId)
                ))
            }
            if NavigationDrawerDestination.businessLegal.isAllowed(by: access) {
                rows.append(BusinessLink(
                    icon: .scale,
                    title: "Legal & verification",
                    line: "Your legal record and documents",
                    identifier: "legal",
                    route: .businessLegal(businessId: businessId)
                ))
            }
            return rows
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: Spacing.s2) {
                ForEach(rows) { row in
                    Button { push(row.route) } label: {
                        HStack(spacing: Spacing.s3) {
                            Icon(row.icon, size: 18, strokeWidth: 2.2, color: Theme.Color.business)
                                .frame(width: 36, height: 36)
                                .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title)
                                    .scaledFont(15, weight: .semibold)
                                    .foregroundStyle(Theme.Color.appText)
                                Text(row.line)
                                    .scaledFont(12.5)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            Spacer(minLength: Spacing.s2)
                            Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                        }
                        .padding(Spacing.s3)
                        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityIdentifier("business.setup.\(row.identifier)")
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .navigationTitle(kind.title)
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("business.setup.\(kind.rawValue)")
    }
}

// MARK: - A screen's own action under a tab's header

/// What an embedded screen's bar offered (Storefront settings, Manage categories), as a small row: the tab's header
/// replaced its title and Back, never its action.
struct EmbeddedTopAction: View {
    let action: ContentDetailTopBarAction?

    var body: some View {
        if let action {
            HStack {
                Spacer(minLength: 0)
                Button { action.handler() } label: {
                    HStack(spacing: 5) {
                        Icon(action.icon, size: 16, strokeWidth: 2.2, color: Theme.Color.business)
                        Text(action.text ?? action.accessibilityLabel)
                            .scaledFont(13, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 36)
                    .background(Theme.Color.businessBg, in: Capsule())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(action.accessibilityLabel)
            }
            .padding(.horizontal, Spacing.s4)
        }
    }
}
