//
//  BusinessCommandCenter.swift
//  Pantopus
//
//  The top of Business Mode's Home (spec 3.2 tab 1): a red banner while new orders wait (into Orders), then four
//  one-tap actions, each only where the person may do it: Take payment (Money, for finance) or Customer inbox (for
//  whoever answers customers), Mark sold out (Catalog · Items & stock), Send invoice (Money) or quotes (Orders ·
//  Quotes), and Post a Moment (where the business may post one). The dashboard's own cards follow, as they were: the
//  action queue, this week's numbers with Insights, the profile strength steps, and every section below.
//

import SwiftUI

/// Where the command center's buttons go (Business Mode's tabs), each nil where the person may not.
public struct BusinessHomeActions {
    var openOrders: (@MainActor () -> Void)?
    var takePayment: (@MainActor () -> Void)?
    var openInbox: (@MainActor () -> Void)?
    var markSoldOut: (@MainActor () -> Void)?
    var sendInvoice: (@MainActor () -> Void)?
    var openQuotes: (@MainActor () -> Void)?
}

struct BusinessCommandCenter: View {
    let pendingOrders: Int
    let actions: BusinessHomeActions
    let onPostMoment: (@MainActor () -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0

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
            tiles.append(Tile(icon: .receiptText, title: "Send invoice", line: "Bill a customer", identifier: "invoice", action: invoice))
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

    /// Two across, as on a phone; on a big screen all of them in one row where each keeps a phone tile's width.
    private func columns(for count: Int) -> [GridItem] {
        let oneRow = CGFloat(count) * 150 + CGFloat(count - 1) * Spacing.s2
        let fits = WideLayout.isBigScreen && !typeSize.isAccessibilitySize && width >= oneRow
        return Array(repeating: GridItem(.flexible(), spacing: Spacing.s2), count: fits ? max(2, count) : 2)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if pendingOrders > 0, let openOrders = actions.openOrders {
                Button(action: openOrders) {
                    HStack(spacing: Spacing.s2) {
                        Circle().fill(Theme.Color.errorSolid).frame(width: 9, height: 9)
                        Text(pendingOrders == 1 ? "1 new order waiting" : "\(pendingOrders) new orders waiting")
                            .scaledFont(15, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s2)
                        Text("Open \u{2192}")
                            .scaledFont(13.5, weight: .bold)
                            .foregroundStyle(Theme.Color.error)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 48)
                    .background(Theme.Color.errorBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("business.home.urgent")
            }
            LazyVGrid(columns: columns(for: tiles.count), spacing: Spacing.s2) {
                ForEach(tiles) { tile in tileView(tile) }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        }
        .padding(.top, 14)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("business.home.commandCenter")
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
            .frame(maxWidth: .infinity, minHeight: 84, alignment: .topLeading)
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
