//
//  CreateOrAskSheet.swift
//  Pantopus
//
//  "Create or ask" (Navigation & UX Simplification, founder 2026-12-20, spec 2.1): the one sheet behind + on Today and
//  Pulse, the ➕ Post pill on Today and the side menu's "Post or ask". Its tiles, each shown only while what it opens is
//  on for the person: Post to Pulse (the composer every other "post" opens), Post a Moment (while Moments is on), Start
//  a Plan (while `plans` is on), Send a card (founder, 2026-12-23: every occasion there is a card for), Post a task (while
//  Open Gigs is on, launch cut #4), and Find help or quotes ("What do you need?" while `real_world_dispatch` is on, else
//  the business search). For a person with a business, a last line switches to it. `RootTabView` hosts the sheet above
//  every tab, and opens what was picked once the sheet has gone.
//

import SwiftUI

/// A tile of "Create or ask".
enum CreateOrAskTile: Hashable {
    case post
    case moment
    case plan
    case card
    case task
    case help
    /// "Posting for <Business>? Switch to Business →".
    case business(id: String, name: String)

    var isBusiness: Bool {
        if case .business = self { return true }
        return false
    }
}

struct CreateOrAskSheet: View {
    /// The first of the person's businesses, for the last line; nil leaves it out.
    let business: NavigationDrawerSwitchTarget?
    let onPick: (CreateOrAskTile) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The sheet is as tall as what it says, and scrolls where a phone is shorter than that.
    @State private var height: CGFloat = 420

    private struct Tile: Identifiable {
        let tile: CreateOrAskTile
        let icon: PantopusIcon
        let title: String
        let line: String
        let identifier: String
        var id: String {
            identifier
        }
    }

    /// The tiles on for this person now (spec 2.1: nothing unavailable ever renders).
    private var tiles: [Tile] {
        var tiles = [
            Tile(
                tile: .post,
                icon: .megaphone,
                title: "Post to Pulse",
                line: "Share a local update, alert or question",
                identifier: "createOrAsk.post"
            )
        ]
        if MomentsFlags.shared.moments {
            tiles.append(Tile(
                tile: .moment,
                icon: .camera,
                title: "Post a Moment",
                line: "Share a live photo or short clip",
                identifier: "createOrAsk.moment"
            ))
        }
        if PlansFlags.shared.plans {
            tiles.append(Tile(
                tile: .plan,
                icon: .calendarPlus,
                title: "Start a Plan",
                line: "Invite people to a dinner, game or event",
                identifier: "createOrAsk.plan"
            ))
        }
        if HolidayCardDoors.shared.sheet != nil {
            tiles.append(Tile(
                tile: .card,
                icon: .mail,
                title: "Send a card",
                line: "A birthday, a thank-you, or your own words",
                identifier: "createOrAsk.card"
            ))
        }
        if LaunchFeatures.openGigs {
            tiles.append(Tile(
                tile: .task,
                icon: .briefcase,
                title: "Post a task",
                line: "Say what you need and get offers",
                identifier: "createOrAsk.task"
            ))
        }
        tiles.append(Tile(
            tile: .help,
            icon: .sparkles,
            title: "Find help or quotes",
            line: DispatchFlags.shared.isOn ? "Ask Pantopus to match local pros or helpers" : "Find a local pro or business",
            identifier: "createOrAsk.help"
        ))
        return tiles
    }

    /// A tile's least height without its padding, so a row's two are as tall as each other. In a wide sheet (the open
    /// iPhone Duo's, the card on an iPad) a tile's words take three rows at most, and it needs less.
    private var tileHeight: CGFloat {
        WideLayout.isBigScreen && typeSize <= .large ? 84 : 104
    }

    /// Two tiles a row, the last of an odd number alone in its own; one a row at the largest text sizes, where half a phone
    /// breaks words apart.
    private var rows: [[Tile]] {
        let tiles = tiles
        let across = typeSize.isAccessibilitySize ? 1 : 2
        return stride(from: 0, to: tiles.count, by: across).map { Array(tiles[$0..<min($0 + across, tiles.count)]) }
    }

    var body: some View {
        ScrollView {
            tilesAndBusiness
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.Color.appBg)
        .dismissesOnEscape()
        .presentationDetentsFittingContentOnIPad([.height(height)], dragIndicator: .visible)
        .accessibilityIdentifier("createOrAsk")
    }

    private var tilesAndBusiness: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Create or ask")
                .scaledFont(17, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, Spacing.s5)
            VStack(spacing: Spacing.s2) {
                ForEach(rows, id: \.first?.id) { row in
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        ForEach(row) { tile in tileView(tile) }
                    }
                    // Beside each other, both as tall as the taller one.
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let business {
                let largest = typeSize.isAccessibilitySize
                let line = largest ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
                    : AnyLayout(HStackLayout(spacing: Spacing.s2))
                Button { pick(.business(id: business.id, name: business.title)) } label: {
                    line {
                        Icon(.store, size: 16, strokeWidth: 2.2, color: Theme.Color.business)
                        Text("Posting for \(business.title)?")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(largest ? nil : 1)
                        if !largest { Spacer(minLength: Spacing.s2) }
                        Text("Switch to Business \u{2192}")
                            .scaledFont(13.5, weight: .bold)
                            .foregroundStyle(Theme.Color.business)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, largest ? Spacing.s3 : 0)
                    .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
                    .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .contentShape(Rectangle())
                    .pointerRowHover(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("createOrAsk.business")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func tileView(_ tile: Tile) -> some View {
        Button { pick(tile.tile) } label: {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Icon(tile.icon, size: 22, strokeWidth: 2, color: Theme.Color.primaryInk)
                    .padding(.bottom, Spacing.s1)
                Text(tile.title)
                    .scaledFont(14.5, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(tile.line)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, minHeight: tileHeight, maxHeight: .infinity, alignment: .topLeading)
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(tile.identifier)
    }

    private func pick(_ tile: CreateOrAskTile) {
        onPick(tile)
        dismiss()
    }
}

// MARK: - 🔍 and + beside 💬

/// 🔍 (Order, book & shop) and + (Create or ask), beside the chat button at the top right of Today and Pulse
/// (spec 2.1: no extra header height). Outside the tab view they draw nothing.
struct TopActionButtons: View {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The screen's name in the identifiers: `today`, `pulse`, `reinventedPulse`.
    let screen: String
    /// Round material faces, for a top line over a map (the new Pulse).
    var floating = false
    /// The doorway's face: 🔍, or a shopping bag where the screen's own search lens already is a magnifier (the new
    /// Pulse's "Ask the map or search"), so two identical buttons never sit side by side.
    var searchIcon: PantopusIcon = .search
    /// The + beside it; off on the new Pulse, whose own + is its + (lead, BRIEF 9 "Pulse, reinvented top line").
    var showsCreate = true

    var body: some View {
        if let rootTabs {
            HStack(spacing: floating ? 2 : 0) {
                button(icon: searchIcon, label: "Order, book & shop", identifier: "\(screen).search") {
                    rootTabs.openOrderBookShop()
                }
                if showsCreate {
                    button(icon: .plus, label: "Create or ask", identifier: "\(screen).create", strong: true) {
                        rootTabs.showsCreateSheet = true
                    }
                }
            }
        }
    }

    private func button(
        icon: PantopusIcon,
        label: String,
        identifier: String,
        strong: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Icon(
                icon,
                size: strong ? 19 : 18,
                strokeWidth: strong ? 2.6 : 2.2,
                color: strong ? Theme.Color.appTextInverse : Theme.Color.appText
            )
            .frame(width: floating ? 36 : 32, height: floating ? 36 : 32)
            .background {
                if strong {
                    Circle().fill(Theme.Color.primarySolid)
                } else if floating {
                    Circle().fill(.regularMaterial)
                } else {
                    Circle().fill(Theme.Color.appSurfaceSunken)
                }
            }
            .pointerLift(cornerRadius: Radii.pill)
            .frame(width: floating ? 40 : 38, height: 44)
            .hitArea(horizontal: floating ? 2 : 3)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}
