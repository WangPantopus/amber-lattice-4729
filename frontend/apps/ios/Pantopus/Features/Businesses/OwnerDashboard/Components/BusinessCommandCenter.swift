//
//  BusinessCommandCenter.swift
//  Pantopus
//
//  The top of Business Mode's Home (spec 3.2 tab 1): what waits, most urgent first, a line each (new orders in red,
//  booking requests, quotes asked), into its own sub-tab and only for someone who may open it; then four
//  one-tap actions, each only where the person may do it: Take payment (Money, for finance) or Customer inbox (for
//  whoever answers customers), Mark sold out (Catalog · Items & stock), Send invoice or quote (Money) or Quotes
//  (Orders · Quotes), and Post a Moment (where the business may post one). The dashboard's own cards follow, as they
//  were: the action queue, this week's numbers with Insights, the profile strength steps, and every section below.
//

import SwiftUI

/// Where the command center's buttons go (Business Mode's tabs), each nil where the person may not.
public struct BusinessHomeActions {
    var openOrders: (@MainActor () -> Void)?
    var openBookingRequests: (@MainActor () -> Void)?
    var openQuoteRequests: (@MainActor () -> Void)?
    var takePayment: (@MainActor () -> Void)?
    var openInbox: (@MainActor () -> Void)?
    var markSoldOut: (@MainActor () -> Void)?
    var sendInvoice: (@MainActor () -> Void)?
    var openQuotes: (@MainActor () -> Void)?
}

struct BusinessCommandCenter: View {
    let businessId: String
    /// New orders, as the dashboard read them; the shared count says it once anything newer has.
    let pendingOrders: Int
    let actions: BusinessHomeActions
    let onPostMoment: (@MainActor () -> Void)?
    /// What else waits: read once this is on screen, and again on every return; a failed read shows nothing.
    @State private var bookingRequests = 0
    @State private var quotesAsked = 0
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize

    private struct Waiting: Identifiable {
        let words: String
        let isUrgent: Bool
        let identifier: String
        let open: @MainActor () -> Void
        var id: String {
            identifier
        }
    }

    private var waiting: [Waiting] {
        let orders = ActiveNowStore.shared.knownNewOrders(businessId: businessId) ?? pendingOrders
        var rows: [Waiting] = []
        if orders > 0, let open = actions.openOrders {
            let words = orders == 1 ? "1 new order waiting" : "\(orders) new orders waiting"
            rows.append(Waiting(words: words, isUrgent: true, identifier: "urgent", open: open))
        }
        if bookingRequests > 0, let open = actions.openBookingRequests {
            let words = bookingRequests == 1 ? "1 booking request" : "\(bookingRequests) booking requests"
            rows.append(Waiting(words: words, isUrgent: false, identifier: "urgent.bookings", open: open))
        }
        if quotesAsked > 0, let open = actions.openQuoteRequests {
            let words = quotesAsked == 1 ? "1 quote asked" : "\(quotesAsked) quotes asked"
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

    /// Two a row, the two of a row starting level; one a row at the accessibility sizes.
    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: Spacing.s2, alignment: .top), count: typeSize.isAccessibilitySize ? 1 : 2)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(waiting) { row in waitingRow(row) }
            LazyVGrid(columns: columns, spacing: Spacing.s2) {
                ForEach(tiles) { tile in tileView(tile) }
            }
        }
        .padding(.top, 14)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("business.home.commandCenter")
        .task(id: scenePhase) { if scenePhase == .active { await readWaiting() } }
    }

    /// Booking requests and quote requests, side by side, each only for someone who may open it.
    private func readWaiting() async {
        let id = businessId
        let mayBook = actions.openBookingRequests != nil, mayQuote = actions.openQuoteRequests != nil
        async let requests: [BookingDTO]? = await mayBook
            ? (try? BookingActions(owner: .business(id: id)).list(status: .pending, search: nil)) : nil
        async let asked = mayQuote ? DispatchInviteRows.load(businessId: id, filter: "sent", api: .shared).invites : []
        let (bookings, quotes) = await (requests, asked)
        guard !Task.isCancelled else { return }
        bookingRequests = bookings?.count ?? 0
        quotesAsked = quotes.count { $0.status == "sent" && $0.dispatchId != nil }
    }

    private func waitingRow(_ row: Waiting) -> some View {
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
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 48)
            .background(
                row.isUrgent ? Theme.Color.errorBg : Theme.Color.warningBg,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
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
