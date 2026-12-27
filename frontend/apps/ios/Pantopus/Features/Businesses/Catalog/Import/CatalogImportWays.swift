//
//  CatalogImportWays.swift
//  Pantopus
//
//  The first page of "Import your catalog" (Wave D): the four ways in as tiles, and the ready-made lists for a trade,
//  each with how many items it has and a few of them.
//

import SwiftUI

@MainActor
struct CatalogImportWays: View {
    @Binding var lane: CatalogImportLane
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Two by two on a big screen, never three and one; one under the other at the accessibility text sizes.
    private var columns: [GridItem] {
        guard WideLayout.isBigScreen else {
            return [GridItem(.adaptive(minimum: 150), spacing: Spacing.s2, alignment: .top)]
        }
        let two = GridItem(.flexible(), spacing: Spacing.s2, alignment: .top)
        return typeSize.isAccessibilitySize ? [two] : [two, two]
    }

    private struct Tile {
        let lane: CatalogImportLane
        let icon: PantopusIcon
        let title: String
        let sub: String
    }

    var body: some View {
        // The spreadsheet and the starter lists share a tile, as they share a need: no website, no till.
        let ways = [
            Tile(lane: .website, icon: .globe, title: "From your website", sub: "Shopify, WooCommerce, menus and PDFs"),
            Tile(lane: .photos, icon: .camera, title: "Snap your menu", sub: "1 to 6 photos, or a PDF"),
            Tile(lane: .till, icon: .zap, title: "Connect your POS", sub: "Square, Shopify or Stripe, kept in step"),
            Tile(lane: .starter, icon: .listChecks, title: "Spreadsheet or starter list", sub: "A CSV file, or a list for your trade")
        ]
        return LazyVGrid(columns: columns, spacing: Spacing.s2) {
            ForEach(ways, id: \.lane) { way in
                let on = way.lane == lane || (way.lane == .starter && lane == .spreadsheet)
                Button { withAnimation(.easeInOut(duration: 0.15)) { lane = way.lane } } label: {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Icon(way.icon, size: 20, color: Theme.Color.business)
                        Text(way.title)
                            .scaledFont(14, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(way.sub)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
                    .padding(Spacing.s3)
                    .background(
                        on ? Theme.Color.businessBg : Theme.Color.appSurface,
                        in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(on ? Theme.Color.business : Theme.Color.appBorder, lineWidth: on ? 1.5 : 1)
                    )
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("catalogImport.lane.\(way.lane.rawValue)")
            }
        }
    }
}

@MainActor
struct CatalogImportStarters: View {
    let title: String
    let templates: [CatalogTemplateDTO]
    let onPick: @MainActor (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title)
                .scaledFont(13, weight: .bold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, Spacing.s1)
            ForEach(templates) { template in
                Button { onPick(template.key) } label: {
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(template.label) \u{00B7} \(template.itemCount) items")
                                .scaledFont(14.5, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(template.sampleItems.joined(separator: ", "))
                                .scaledFont(12.5)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(2)
                        }
                        .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s0)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("catalogImport.template.\(template.key)")
            }
        }
    }
}
