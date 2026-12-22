//
//  BusinessLinkList.swift
//  Pantopus
//
//  The links to a business's screens that Business Mode gathers on one page (Reviews, Loyalty & Offers, the setup rows):
//  a row each on a phone, tiles side by side on a big screen (an iPad window, the open iPhone Duo), where three rows left
//  most of the page empty.
//

import SwiftUI

/// A row that opens one of the business's screens.
struct BusinessLink: Identifiable {
    let icon: PantopusIcon
    let title: String
    let line: String
    let identifier: String
    let route: HubRoute
    /// How it stands now ("On · 12 customers"), under the line on a big screen's tile.
    var standing: String?

    var id: String {
        identifier
    }
}

struct BusinessLinkList: View {
    let links: [BusinessLink]
    /// Before each link's identifier ("business.setup").
    let identifierPrefix: String
    let onOpen: @MainActor (HubRoute) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// Two across on the open Duo, three in an iPad's column.
    private static let narrowestTile: CGFloat = 240

    var body: some View {
        ScrollView {
            if WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize {
                LazyVGrid(
                    columns: WideLayout.gridColumns(phone: 1, minimum: Self.narrowestTile, spacing: Spacing.s3, alignment: .top),
                    spacing: Spacing.s3
                ) {
                    ForEach(links) { link in
                        button(link) { tile(link) }
                            .listKeyHighlight(link.id)
                    }
                }
                .padding(Spacing.s4)
            } else {
                VStack(spacing: Spacing.s2) {
                    ForEach(links) { link in
                        button(link) { row(link) }
                            .listKeyHighlight(link.id)
                    }
                }
                .padding(Spacing.s4)
            }
        }
        .listKeys(links, columns: columns) { onOpen($0.route) }
    }

    /// How many tiles lie side by side in a list this wide.
    private func columns(in width: CGFloat) -> Int {
        guard !dynamicTypeSize.isAccessibilitySize else { return 1 }
        return WideLayout.gridColumnCount(
            width: width - 2 * Spacing.s4,
            phone: 1,
            minimum: Self.narrowestTile,
            spacing: Spacing.s3
        )
    }

    private func button(_ link: BusinessLink, @ViewBuilder label: () -> some View) -> some View {
        Button { onOpen(link.route) } label: {
            label()
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .pointerCardHover()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("\(identifierPrefix).\(link.identifier)")
    }

    private func row(_ link: BusinessLink) -> some View {
        HStack(spacing: Spacing.s3) {
            icon(link)
            VStack(alignment: .leading, spacing: 2) {
                Text(link.title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(link.line)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
        }
        .padding(Spacing.s3)
    }

    private func tile(_ link: BusinessLink) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(alignment: .top) {
                icon(link)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.bottom, Spacing.s2)
            Text(link.title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(link.line)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let standing = link.standing {
                Text(standing)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .padding(.top, Spacing.s1)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s4)
        // Level with the tallest tile in its row.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func icon(_ link: BusinessLink) -> some View {
        Icon(link.icon, size: 18, strokeWidth: 2.2, color: Theme.Color.business)
            .frame(width: 36, height: 36)
            .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }
}
