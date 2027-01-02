//
//  BusinessCommandCenter.swift
//  Pantopus
//
//  The top of Business Mode's Home (spec 3.2 tab 1): what needs this member, the nearest deadline first, a row each that
//  opens it (`BusinessNeedsYouList`); while that list can't be read, what waits is counted instead, a line each (new
//  orders in red, booking requests, quotes asked), into its own sub-tab and only for someone who may open it; then four
//  one-tap actions, each only where the person may do it: Take payment (Money, for finance) or Customer inbox (for
//  whoever answers customers), Mark sold out (Catalog · Items & stock), Send invoice or quote (Money) or Quotes
//  (Orders · Quotes), and Post a Moment (where the business may post one). The dashboard's own cards follow, as they
//  were: the action queue, this week's numbers with Insights, the profile strength steps, and every section below.
//  On a big screen it runs over both columns under it: what waits side by side, and the actions in one row.
//

import SwiftUI

/// Where the command center's buttons go (Business Mode's tabs), each nil where the person may not.
public struct BusinessHomeActions {
    var openOrders: (@MainActor () -> Void)?
    var openBookingRequests: (@MainActor () -> Void)?
    var openCrewDays: (@MainActor () -> Void)?
    var openQuoteRequests: (@MainActor () -> Void)?
    var takePayment: (@MainActor () -> Void)?
    var openInbox: (@MainActor () -> Void)?
    var markSoldOut: (@MainActor () -> Void)?
    var sendInvoice: (@MainActor () -> Void)?
    var openQuotes: (@MainActor () -> Void)?

    /// A tab can still have its earlier role after returning from another screen. Only remove actions here.
    @MainActor
    func limited(to dashboard: BusinessTeamAccessDTO) -> Self {
        guard dashboard.hasAccess else { return Self() }
        let access = NavigationDrawerAccess(
            hasAccess: true,
            isOwner: dashboard.isOwner == true,
            permissions: Set(dashboard.permissions)
        )
        var available = self
        if !access.allows(.orders) { available.openOrders = nil }
        if !access.allows(.inbox) { available.openInbox = nil }
        if !access.allows(.quotes) {
            available.openQuoteRequests = nil
            available.openQuotes = nil
        }
        if !access.business("finance.view") { available.takePayment = nil }
        if !access.business("finance.manage") { available.sendInvoice = nil }
        if !BusinessCatalogRights(access).changesStock { available.markSoldOut = nil }
        return available
    }
}

struct BusinessCommandCenter: View {
    let businessId: String
    /// New orders, as the dashboard read them; the shared count says it once anything newer has.
    let pendingOrders: Int
    var pickupLine: String?
    /// "1 refund asked for", and the order that has to be answered first.
    var refundAsks: BusinessDashboardResponse.RefundAsks?
    var returnAsks: BusinessDashboardResponse.RefundAsks?
    var tableRequests: BusinessDashboardResponse.TableRequests?
    var crewDayRequests: BusinessDashboardResponse.CrewDayRequests?
    let actions: BusinessHomeActions
    let onPostMoment: (@MainActor () -> Void)?
    /// Ask Pantopus about this business: shown once the server says that it keeps such questions apart.
    var onAsk: (@MainActor () -> Void)?
    @State private var canAsk = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0
    @State private var needs = BusinessNeedsYouModel()
    /// The open Duo's fold where it runs down the rows: each keeps to its own side of it.
    @State private var hinge: PlaceHinge?

    private struct Waiting: Identifiable {
        let words: String
        let isUrgent: Bool
        let identifier: String
        let open: @MainActor () -> Void
        var id: String {
            identifier
        }
    }

    private var orders: Int {
        ActiveNowStore.shared.knownNewOrders(businessId: businessId) ?? pendingOrders
    }

    /// What waits is read again when the app or this page comes back, and when an order came in or was answered.
    private struct Reading: Equatable {
        let phase: ScenePhase
        let orders: Int
    }

    private func look() async {
        await needs.read(businessId: businessId)
        guard needs.isMissing, !Task.isCancelled else { return }
        await ActiveNowStore.shared.readAsked(
            businessId: businessId,
            bookings: actions.openBookingRequests != nil,
            quotes: actions.openQuoteRequests != nil
        )
    }

    private var waiting: [Waiting] {
        let asked = ActiveNowStore.shared.asked(businessId: businessId)
        var rows: [Waiting] = []
        if orders > 0, let open = actions.openOrders {
            let words = orders == 1 ? "1 new order waiting" : "\(orders) new orders waiting"
            rows.append(Waiting(words: words, isUrgent: true, identifier: "urgent", open: open))
        }
        if let pickupLine, !pickupLine.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, let open = actions.openOrders {
            rows.append(Waiting(words: pickupLine, isUrgent: false, identifier: "urgent.pickups", open: open))
        }
        if let refundAsks, let openOrders = actions.openOrders {
            rows.append(Waiting(words: refundAsks.line, isUrgent: false, identifier: "urgent.refunds") {
                guard let order = refundAsks.orderId else {
                    BusinessRefundAsksWanted.shared.businessId = businessId.lowercased()
                    return openOrders()
                }
                DeepLinkRouter.shared.handle(path: "/business/\(businessId)/orders/\(order)")
            })
        }
        if let returnAsks, let openOrders = actions.openOrders {
            rows.append(Waiting(words: returnAsks.line, isUrgent: false, identifier: "urgent.returns") {
                guard let order = returnAsks.orderId else {
                    let wanted = BusinessRefundAsksWanted.shared
                    (wanted.tab, wanted.businessId) = (.returnAsks, businessId.lowercased())
                    return openOrders()
                }
                DeepLinkRouter.shared.handle(path: "/business/\(businessId)/orders/\(order)")
            })
        }
        if let tableRequests {
            rows.append(Waiting(words: tableRequests.line, isUrgent: false, identifier: "urgent.tables") {
                let one = tableRequests.requestId.map { "/\($0)" } ?? ""
                DeepLinkRouter.shared.handle(path: "/business/\(businessId)/tables\(one)")
            })
        }
        if let crewDayRequests, let open = actions.openCrewDays {
            rows.append(Waiting(words: crewDayRequests.line, isUrgent: false, identifier: "urgent.crewDays", open: open))
        }
        if asked.bookings > 0, let open = actions.openBookingRequests {
            let words = asked.bookings == 1 ? "1 booking request" : "\(asked.bookings) booking requests"
            rows.append(Waiting(words: words, isUrgent: false, identifier: "urgent.bookings", open: open))
        }
        if asked.quotes > 0, let open = actions.openQuoteRequests {
            let words = asked.quotes == 1 ? "1 quote asked" : "\(asked.quotes) quotes asked"
            rows.append(Waiting(words: words, isUrgent: false, identifier: "urgent.quotes", open: open))
        }
        return rows
    }

    private struct Tile: Identifiable {
        let icon: PantopusIcon
        let title: String
        let line: String
        let identifier: String
        let action: @MainActor () -> Void
        var id: String {
            identifier
        }
    }

    private var tiles: [Tile] {
        var tiles: [Tile] = []
        if let take = actions.takePayment {
            tiles.append(Tile(
                icon: .qrCode,
                title: "Take payment",
                line: "Counter QR or pay link",
                identifier: "takePayment",
                action: take
            ))
        } else if let inbox = actions.openInbox {
            tiles.append(Tile(icon: .inbox, title: "Customer inbox", line: "Answer customers", identifier: "inbox", action: inbox))
        }
        if let soldOut = actions.markSoldOut {
            tiles.append(Tile(icon: .zap, title: "Mark sold out", line: "One-tap stock update", identifier: "soldOut", action: soldOut))
        }
        if let invoice = actions.sendInvoice {
            tiles.append(Tile(
                icon: .receiptText,
                title: "Send invoice or quote",
                line: "Bill a customer",
                identifier: "invoice",
                action: invoice
            ))
        } else if let quotes = actions.openQuotes {
            tiles.append(Tile(icon: .fileText, title: "Quotes", line: "Answer quote requests", identifier: "quotes", action: quotes))
        }
        if let onPostMoment {
            tiles.append(Tile(
                icon: .camera,
                title: "Post a Moment",
                line: "Link an item to buy",
                identifier: "moment",
                action: onPostMoment
            ))
        }
        return tiles
    }

    /// The columns of `count` things in a row, starting level: `phone` of them on a phone and one at the accessibility
    /// sizes. On a big screen all of them side by side where each keeps `minimum`, else two; on the open Duo held
    /// sideways as many each side of the fold as fit there.
    private func columns(for count: Int, phone: Int, minimum: CGFloat) -> [GridItem] {
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize else {
            return Self.equal(typeSize.isAccessibilitySize ? 1 : phone)
        }
        if hinge != nil, let sides = WideLayout.columns(width: width, hinge: hinge) {
            let leading = min((count + 1) / 2, Self.fitting(sides.leadingWidth, minimum: minimum))
            let trailing = min(count - leading, Self.fitting(sides.trailingWidth, minimum: minimum))
            return Self.fixed(leading, in: sides.leadingWidth, then: sides.trailingX - sides.leadingWidth)
                + Self.fixed(trailing, in: sides.trailingWidth, then: nil)
        }
        let fitting = Self.fitting(width, minimum: minimum)
        return Self.equal(max(phone, fitting >= count ? count : min(2, fitting)))
    }

    private static func fitting(_ width: CGFloat, minimum: CGFloat) -> Int {
        max(1, Int((width + Spacing.s2) / (minimum + Spacing.s2)))
    }

    private static func equal(_ count: Int) -> [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: Spacing.s2, alignment: .top), count: count)
    }

    /// `count` columns filling `width`, with `gap` after the last of them.
    private static func fixed(_ count: Int, in width: CGFloat, then gap: CGFloat?) -> [GridItem] {
        guard count > 0 else { return [] }
        let column = (width - CGFloat(count - 1) * Spacing.s2) / CGFloat(count)
        return (1...count).map { GridItem(.fixed(column), spacing: $0 == count ? gap : Spacing.s2, alignment: .top) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if canAsk, let onAsk {
                AskPantopusBox(
                    title: "Ask about this business",
                    spokenLabel: "Ask Pantopus about this business",
                    identifier: "business.home.ask",
                    action: onAsk
                )
            }
            whatNeedsYou
            LazyVGrid(columns: columns(for: tiles.count, phone: 2, minimum: 150), alignment: .leading, spacing: Spacing.s2) {
                ForEach(tiles) { tile in tileView(tile) }
            }
        }
        .padding(.top, 14)
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("business.home.commandCenter")
        .task {
            guard onAsk != nil, !canAsk else { return }
            let health: AIHealthResponse? = try? await APIClient.shared.request(AIEndpoints.health)
            canAsk = (health?.businessAsk ?? 0) >= 1
        }
        // Read once this is on screen, again on every return, and every two minutes while it stays.
        .task(id: Reading(phase: scenePhase, orders: orders)) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await look()
                try? await Task.sleep(for: .seconds(120))
            }
        }
    }

    @ViewBuilder
    private var whatNeedsYou: some View {
        if let list = needs.list, !list.items.isEmpty || !list.unread.isEmpty {
            BusinessNeedsYouList(
                businessId: businessId,
                list: list,
                isReading: needs.isReading,
                columns: { columns(for: $0, phone: 1, minimum: 280) },
                onRetry: retry
            )
        }
        if needs.hasFailed {
            BusinessNeedsYouNotice(
                lines: ["We couldn’t check what needs you just now."],
                isReading: needs.isReading,
                identifier: "business.home.needsYou.failed",
                onRetry: retry
            )
        }
        // The dashboard says something waits: its place is held while the list is read, so the buttons don't slide away.
        let rows = needs.isMissing || needs.isFirstRead ? waiting : []
        if !rows.isEmpty {
            let across = columns(for: rows.count, phone: 1, minimum: 280)
            LazyVGrid(columns: across, alignment: .leading, spacing: Spacing.s2) {
                ForEach(rows) { row in
                    if needs.isFirstRead {
                        Shimmer(height: 56, cornerRadius: Radii.lg).accessibilityHidden(true)
                    } else {
                        waitingRow(row, isLong: isLong(across))
                    }
                }
            }
        }
    }

    private func retry() {
        Task { await look() }
    }

    /// A line too long to read across: "Open" then follows its words instead of standing at the far end. Not at the
    /// accessibility sizes, where the words need the whole line and wrap.
    private func isLong(_ columns: [GridItem]) -> Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize && hinge == nil
            && width / CGFloat(max(1, columns.count)) > 568
    }

    private func waitingRow(_ row: Waiting, isLong: Bool) -> some View {
        Button(action: row.open) {
            HStack(spacing: Spacing.s2) {
                Circle().fill(row.isUrgent ? Theme.Color.errorSolid : Theme.Color.warningSolid).frame(width: 9, height: 9)
                Text(row.words)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Text("Open \u{2192}")
                    .scaledFont(13.5, weight: .bold)
                    .foregroundStyle(row.isUrgent ? Theme.Color.error : Theme.Color.warning)
            }
            .fixedSize(horizontal: isLong, vertical: false)
            .padding(.horizontal, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(
                row.isUrgent ? Theme.Color.errorBg : Theme.Color.warningBg,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .pointerCardHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("business.home.\(row.identifier)")
    }

    private func tileView(_ tile: Tile) -> some View {
        Button(action: tile.action) {
            VStack(alignment: .leading, spacing: 3) {
                Icon(tile.icon, size: 20, strokeWidth: 2.2, color: Theme.Color.business)
                    .padding(.bottom, 2)
                Text(tile.title)
                    .scaledFont(14.5, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text(tile.line)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // The two of a row are as tall as the taller.
            .frame(maxWidth: .infinity, minHeight: 84, maxHeight: .infinity, alignment: .topLeading)
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .pointerCardHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("business.home.\(tile.identifier)")
    }
}

// MARK: - Business Mode's Home

private struct OwnerIsTabRootKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// The owner dashboard is Business Mode's Home: its top bar carries ☰ in place of Back.
    var ownerIsTabRoot: Bool {
        get { self[OwnerIsTabRootKey.self] }
        set { self[OwnerIsTabRootKey.self] = newValue }
    }
}
