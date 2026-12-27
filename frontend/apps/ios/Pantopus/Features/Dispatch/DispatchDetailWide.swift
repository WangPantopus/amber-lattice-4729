//
//  DispatchDetailWide.swift
//  Pantopus
//
//  A request on a big screen (the big screens build, 2026-12-21): where it
//  stands, what it is about and its buttons in a panel on the leading side, as
//  on the app's other detail pages, and beside it what came of it: the quotes
//  next to each other, who is doing it and the proof, an item's offers. On the
//  open iPhone Duo held sideways the panel ends at the fold. A request with
//  nothing to show beside that, a narrow window and the accessibility text
//  sizes keep one page, in a phone's order.
//

import SwiftUI

/// The room a request's parts are drawn in.
struct DispatchRoom {
    /// The panel stands beside the page: it holds where the request stands and what it is about.
    var isBeside = false
    /// How wide a part may be on a big screen; nil on a phone, whose layout doesn't ask.
    var width: CGFloat?

    static let phone = DispatchRoom()
}

/// A request's panel and page on an iPad or a Duo, over or beside its buttons.
struct DispatchDetailPanes<Panel: View, Page: View, Bar: View>: View {
    /// There is something to stand beside the panel.
    let splits: Bool
    /// The page holds this many cards side by side (the quotes), so it may be wider than a column of text.
    var cards = 0
    let onRefresh: @MainActor () async -> Void
    @ViewBuilder let panel: (DispatchRoom) -> Panel
    @ViewBuilder let page: (DispatchRoom) -> Page
    /// Under the page, or in the panel beside it (true).
    @ViewBuilder let bar: (Bool) -> Bar

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @State private var hinge: PlaceHinge?

    /// Three quotes at a card's width.
    private static var cardsWidth: CGFloat {
        984
    }

    /// The narrowest page with the panel beside it; with cards to compare, one that holds two of them on a line there.
    private var minimumWidth: CGFloat {
        let minimum = isOpenedBesideList ? ListBesideDetailWidth.minimumDetailWithPanel : ContentDetailBeside.minimumWidth
        guard cards > 1 else { return minimum }
        // The panel at its narrowest, the line beside it, the page's margins, and two cards of 200 pt.
        return max(minimum, 360 + 1 + 2 * Spacing.s4 + 2 * 200 + Spacing.s3)
    }

    var body: some View {
        let allowed = splits && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let minimum = minimumWidth
        // Read in layout, so the first pass already picks. One tree for both layouts: the page keeps its scroll view,
        // and what is typed in it, through a turn or a fold.
        GeometryReader { proxy in
            panes(in: proxy.size.width, isBeside: allowed && proxy.size.width >= minimum)
        }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: allowed ? minimum : .infinity)
        // One page keeps to one side of the half-folded Duo's fold.
        .background {
            if !allowed { Color.clear.readableColumnBesideFold() }
        }
    }

    private func panes(in width: CGFloat, isBeside: Bool) -> some View {
        let panelWidth = ContentDetailBeside.panel(in: width, hinge: hinge)
        let foldGap = isBeside ? ContentDetailBeside.foldGap(in: width, hinge: hinge) : 0
        let widest = cards > 0 ? Self.cardsWidth : ContentDetailBeside.bodyReadingWidth
        let pageWidth = isBeside ? min(width - panelWidth - foldGap - 1 - 2 * Spacing.s4, widest) : width - 2 * Spacing.s4
        return HStack(spacing: Spacing.s0) {
            if isBeside {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        panel(DispatchRoom(isBeside: true, width: panelWidth - 2 * Spacing.s4))
                    }
                    .padding(Spacing.s4)
                }
                .refreshable { await onRefresh() }
                .safeAreaInset(edge: .bottom, spacing: 0) { bar(true) }
                .frame(width: panelWidth)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("dispatch.detail.panel")
                if foldGap > 0 {
                    // Over the Duo's fold: the page starts past it.
                    Color.clear.frame(width: foldGap)
                }
                Divider().background(Theme.Color.appBorderSubtle)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    page(DispatchRoom(isBeside: isBeside, width: WideLayout.isBigScreen ? max(0, pageWidth) : nil))
                }
                .frame(maxWidth: isBeside ? widest : .infinity, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(Spacing.s4)
            }
            .refreshable { await onRefresh() }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !isBeside { bar(false) }
        }
    }
}

/// How cards to choose between stand in rows on a big screen: as many across as fit, up to `most`.
struct DispatchCardLines {
    let count: Int
    let room: CGFloat
    let narrowest: CGFloat
    let most: Int

    var across: Int {
        max(1, min(most, Int((room + Spacing.s3) / (narrowest + Spacing.s3)), count))
    }

    /// The cards in the same row as the one at `index`, with it.
    func line(of index: Int) -> Range<Int> {
        let first = index / across * across
        return first..<min(first + across, count)
    }
}

/// Things to choose between, next to each other on a big screen: as many across as fit, up to `most`, each row's cards as
/// tall as each other so their buttons line up, and what doesn't fit wraps under them. One alone is no banner.
struct DispatchCardRows<Item: Identifiable, Card: View>: View {
    let items: [Item]
    /// How wide the rows are.
    let room: CGFloat
    /// The narrowest a card gets.
    let narrowest: CGFloat
    let most: Int
    @ViewBuilder let card: (Item) -> Card

    @ScaledMetric private var widestAlone: CGFloat = 440

    var body: some View {
        let across = DispatchCardLines(count: items.count, room: room, narrowest: narrowest, most: most).across
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(Array(stride(from: 0, to: items.count, by: across)), id: \.self) { start in
                HStack(alignment: .top, spacing: Spacing.s3) {
                    ForEach(items[start..<min(start + across, items.count)]) { item in
                        card(item).frame(maxWidth: .infinity)
                    }
                    // A last row that isn't full keeps the width of the cards over it.
                    ForEach(0..<max(0, start + across - items.count), id: \.self) { _ in
                        Color.clear.frame(maxWidth: .infinity, maxHeight: 1)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: across == 1 && items.count == 1 ? widestAlone : .infinity)
    }
}

/// Reading a request: the shapes of the layout it comes in.
struct DispatchDetailLoading: View {
    var body: some View {
        Group {
            if WideLayout.isBigScreen {
                DispatchDetailPanes(
                    splits: true,
                    onRefresh: {},
                    panel: { _ in about },
                    page: { room in
                        if room.isBeside {
                            Shimmer(height: 180, cornerRadius: Radii.lg)
                            Shimmer(height: 56, cornerRadius: Radii.lg)
                        } else {
                            about
                        }
                    },
                    bar: { _ in EmptyView() }
                )
            } else {
                ScrollView {
                    VStack(spacing: Spacing.s3) { about }
                        .padding(Spacing.s4)
                }
            }
        }
        .accessibilityIdentifier("dispatch.detail.loading")
    }

    @ViewBuilder private var about: some View {
        Shimmer(height: 110, cornerRadius: Radii.lg)
        Shimmer(height: 180, cornerRadius: Radii.lg)
    }
}

extension DispatchDTO {
    /// The requester's: quotes that can be picked now.
    var hasQuotesToPick: Bool {
        role == "requester" && !openQuotes.isEmpty && actions.approve
    }

    /// Something came of it, or there is a next step: it stands beside what the request is about on a big screen.
    /// One that was filled, passed on or closed with nobody is a short page.
    @MainActor var hasMoreToShow: Bool {
        if dispatchKind == "item" { return GoodsItemSection.hasSteps(self) }
        switch role {
        case "released":
            return false
        case "invited":
            return scope != nil && !["released", "expired"].contains(invite?.status ?? "")
        case "fulfiller":
            return scope != nil
        default:
            let isOpen = !DispatchStatusLook.isClosed(status ?? "")
            let hasDoer = fulfiller != nil || help?.fulfillerPerson != nil
            return isOpen || hasDoer || completionProof?.isEmpty == false || help?.payment?.sentence != nil
        }
    }
}
