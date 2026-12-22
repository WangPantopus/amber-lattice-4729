//
//  BusinessLinkList.swift
//  Pantopus
//
//  The links to a business's screens that Business Mode gathers on one page (Loyalty & Offers, the setup rows): a row
//  each on a phone (`BusinessLinkRow`), rows with the screen one of them opens beside them on a big screen
//  (`BusinessLinksBeside`), and tiles side by side where that doesn't fit (the open iPhone Duo upright, half an iPad).
//

import SwiftUI

/// A row that opens one of the business's screens.
struct BusinessLink: Identifiable {
    let icon: PantopusIcon
    let title: String
    let line: String
    let identifier: String
    /// The screen it opens; nil where the page itself opens something over it (Scan coupon).
    var route: HubRoute?
    /// How it stands now ("On · 12 customers"), under the line on a big screen.
    var standing: String?
    /// Its screen can stand beside the rows. False for one that wants the page to itself: the editor with the page beside
    /// its fields, a list that opens its own items beside it.
    var opensBeside = false

    var id: String {
        identifier
    }
}

/// The links with the screen one of them opens beside them: on an iPad, and on the open Duo held sideways with the fold
/// between. The first that can stand there does from the start, so the page shows something at once: the public page beside
/// "Edit your page", the log beside "Legal & verification". Elsewhere it is the list alone, and a tap pushes; what was
/// picked, or changed and not saved, stays open there too, with a Back over it (`ListBesideDetail`).
struct BusinessLinksBeside: View {
    let links: [BusinessLink]
    /// Before each link's identifier ("business.setup").
    let identifierPrefix: String
    /// The page has a Back in the navigation bar, which asks before it throws away what was typed beside the rows.
    let hasBack: Bool
    /// The screen beside the rows changed what one of them says.
    var onItemChanged: (@MainActor () -> Void)?
    let onOpen: @MainActor (BusinessLink) -> Void
    @Environment(\.openBeside) private var openBeside
    @Environment(\.dismiss) private var dismiss
    /// The one open, by its id: beside the rows always one of them.
    @State private var form = BesideForm<String>()
    /// It was tapped, not only there from the start.
    @State private var isPicked = false

    var body: some View {
        if WideLayout.mayBeBigScreen, openBeside != nil, let first = links.first(where: \.opensBeside) {
            ListBesideDetail(opened: $form.opened, onItemChanged: onItemChanged, onItemClosed: closed) { beside in
                BusinessLinkList(
                    links: links,
                    identifierPrefix: identifierPrefix,
                    openedBeside: beside ? form.item ?? first.id : nil
                ) { link in
                    if beside, link.opensBeside {
                        isPicked = true
                        form.show(link.id)
                    } else {
                        onOpen(link)
                    }
                }
                .onChange(of: beside, initial: true) { _, beside in keepOneOpen(first.id, beside: beside) }
                .onChange(of: form.item) { _, item in
                    guard item == nil else { return }
                    isPicked = false
                    keepOneOpen(first.id, beside: beside)
                }
            } detail: { id in
                screen(of: id)
            } placeholder: {
                EmptyView()
            }
            .asksBeforeDiscarding($form, replacesBack: hasBack) { dismiss() }
        } else {
            BusinessLinkList(links: links, identifierPrefix: identifierPrefix, onOpen: onOpen)
        }
    }

    /// Beside the rows the first is open until another is picked: opened as any other, so a turn or a fold with something
    /// typed in it keeps it. Without room beside them the page starts with its rows.
    private func keepOneOpen(_ first: String, beside: Bool) {
        if beside {
            if form.item == nil { form.show(first) }
        } else if !isPicked, !form.hasChanges {
            form.show(nil)
        }
    }

    /// The one open closed itself: nothing to ask.
    private func closed() {
        form.close()
    }

    private func screen(of id: String) -> AnyView? {
        guard let route = links.first(where: { $0.id == id })?.route else { return nil }
        return openBeside?(route)
    }
}

struct BusinessLinkList: View {
    let links: [BusinessLink]
    /// Before each link's identifier ("business.setup").
    let identifierPrefix: String
    /// The link whose screen stands beside the list, by its id; nil where none does.
    var openedBeside: String?
    let onOpen: @MainActor (BusinessLink) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// Two across on the open Duo, three in an iPad's column.
    private static let narrowestTile: CGFloat = 240

    var body: some View {
        ScrollView {
            if WideLayout.isBigScreen, openedBeside == nil, !dynamicTypeSize.isAccessibilitySize {
                FoldClearGrid(phone: 1, minimum: Self.narrowestTile, spacing: Spacing.s3) {
                    ForEach(links) { link in
                        tile(link)
                            .listKeyHighlight(link.id)
                    }
                }
                .padding(Spacing.s4)
            } else {
                VStack(spacing: Spacing.s2) {
                    ForEach(links) { link in
                        BusinessLinkRow(
                            icon: link.icon,
                            title: link.title,
                            line: link.line,
                            identifier: identifier(of: link),
                            standing: openedBeside == nil ? nil : link.standing,
                            place: place(of: link)
                        ) { onOpen(link) }
                            .listKeyHighlight(link.id)
                    }
                }
                .padding(Spacing.s4)
            }
        }
        .listKeys(links, columns: columns) { onOpen($0) }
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

    private func place(of link: BusinessLink) -> BusinessLinkRow.Place {
        guard let openedBeside, link.opensBeside else { return .elsewhere }
        return link.id == openedBeside ? .openBeside : .beside
    }

    private func identifier(of link: BusinessLink) -> String {
        "\(identifierPrefix).\(link.identifier)"
    }

    private func tile(_ link: BusinessLink) -> some View {
        Button { onOpen(link) } label: {
            words(of: link)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .pointerCardHover()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier(of: link))
    }

    private func words(of link: BusinessLink) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(alignment: .top) {
                Icon(link.icon, size: 18, strokeWidth: 2.2, color: Theme.Color.business)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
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
}

/// A row that opens one of the business's screens, or something over the page.
struct BusinessLinkRow: View {
    /// Where its screen goes: a page of its own, or the side of a big screen, where it may stand already.
    enum Place {
        case elsewhere, beside, openBeside
    }

    let icon: PantopusIcon
    let title: String
    let line: String
    let identifier: String
    /// How it stands now, beside the screen it opens; phones don't ask.
    var standing: String?
    var place = Place.elsewhere
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, strokeWidth: 2.2, color: Theme.Color.business)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(line)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                    if let standing {
                        Text(standing)
                            .scaledFont(12.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                            .multilineTextAlignment(.leading)
                    }
                }
                Spacer(minLength: Spacing.s2)
                if place == .elsewhere {
                    Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                }
            }
            .padding(Spacing.s3)
            .background(
                place == .openBeside ? Theme.Color.businessBg : Theme.Color.appSurface,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(place == .openBeside ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(place == .openBeside ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}
