//
//  BusinessMapView.swift
//  Pantopus
//
//  The business map (founder, 2026-12-09: "reference the map of the Pulse screen, basically we want the same, just
//  here for businesses"; build contract §1). The map is the screen, laid out as the Pulse map is: the side menu button
//  and the search box on one line at the top, one row of chips under it, the list as the Pulse sheet with its three
//  rests (peek, half, full) that moves only by its header (`ReinventedPulseSheet`, reused as it is), locate and zoom
//  at the right edge, and at peek the deck of cards, one per business. A pin's card opens in the sheet. From 700 pt
//  wide the list is a panel at the left, 380 pt wide, that folds away. Opened from the side menu's "Discover
//  businesses" while the server switch `business_map` is on.
//

import MapKit
import SwiftUI

struct BusinessMapView: View {
    typealias Height = ReinventedPulseView.Height

    let actions: BusinessMapActions

    @State var map = BusinessMapModel()
    @State var list = BusinessMapListModel()
    @State var suggest = BusinessMapSuggestModel()
    @State var height: Height = .half
    /// Whose card the sheet shows (nil: the list).
    @State var card: BusinessMapCardTarget?
    /// 700 pt wide or more: the panel is put away at the left edge.
    @State private var folded = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The map's rest count when the search was made: "Search this area" shows only once the person has moved the map
    /// since (a glide to a chosen card is not a rest of theirs).
    @State private var searchedAtRest = 0
    /// The top line and the chips, as drawn (taller with a larger text size).
    @State private var headerHeight: CGFloat = Spacing.s2 + Spacing.s12 + Spacing.s2 + 52 + Spacing.s2

    var body: some View {
        GeometryReader { geo in
            let wide = ReinventedPulseColumns.fits(width: geo.size.width)
            ZStack(alignment: .top) {
                BusinessMapMap(map: map) { pick($0, in: geo, wide: wide) }
                    .ignoresSafeArea()
                if wide {
                    BusinessMapPanel(
                        folded: $folded,
                        size: geo.size,
                        top: topHeight + Spacing.s1,
                        line: sheetLine,
                        accessory: accessory,
                        content: listContent,
                        header: header
                    )
                    rail
                        .padding(.top, topHeight)
                        .padding(.trailing, Spacing.s2)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                    sources
                        .padding(Spacing.s3)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                } else {
                    overMap(in: geo)
                }
            }
            .onChange(of: map.chosen?.id) { _, _ in glide(in: geo, wide: wide) }
        }
        // Typing in the search box at the top moves nothing: the sheet and the map stay where they are.
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .task { await map.start() }
        .onChange(of: map.rests) { _, _ in followMap() }
        .onChange(of: map.mode) { _, _ in followMap() }
        // A search's answer: the map shows its results.
        .onChange(of: list.searched) { _, _ in showSearchOnMap() }
        .onChange(of: list.listings) { _, _ in showSearchOnMap() }
        .onChange(of: list.results) { _, _ in showSearchOnMap() }
        .onChange(of: list.items) { _, _ in showSearchOnMap() }
        .onChange(of: list.expandedNonce) { _, _ in flyToExpandedResult() }
        // A business's card opened (a pin, a card of the deck, a row of the list): once per opening, for its funnel.
        .onChange(of: card?.id) { _, _ in
            if case let .business(marker) = card {
                BusinessBeacon.send(.mapCardOpen, businessId: marker.businessUserId, source: .businessMap)
            }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("businessMap")
    }

    // MARK: - A phone: the sheet over the map

    @ViewBuilder
    private func overMap(in geo: GeometryProxy) -> some View {
        let sheetTop = ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.top(of: height, in: geo.size.height, fullTop: topHeight)
        rail
            .padding(.top, topHeight)
            .padding(.trailing, Spacing.s2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
            .opacity(height == .full ? 0 : 1)
        if height == .peek, !map.items.isEmpty {
            BusinessMapDeck(map: map) { open($0) }
                .padding(.bottom, ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.peekHeight + Spacing.s2)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .transition(.opacity)
        }
        if height != .full {
            // Just above the sheet (or the deck at peek), however many lines it takes.
            let deck = height == .peek && !map.items.isEmpty ? BusinessMapDeck.height + Spacing.s2 : 0
            sources
                .padding(.horizontal, Spacing.s3)
                .padding(.bottom, max(geo.size.height - sheetTop + deck + Spacing.s1, 0))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        }
        ReinventedPulseSheet(
            rest: $height,
            height: geo.size.height,
            fullTop: topHeight,
            line: sheetLine,
            lineDimmed: map.mode == .loading,
            // At full the Pulse sheet's own "+" sits there; without one, the accessory keeps its margin.
            accessory: accessory.padding(.trailing, height == .full ? Spacing.s3 : 0),
            content: listContent
        ) { _ in EmptyView() }
        header
            .background(height == .full ? Theme.Color.appBg : Color.clear)
    }

    /// The top line, the chips under it, optional located-address pill, autocomplete overlay, and "Search this area".
    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            BusinessMapTopLine(
                list: list,
                map: map,
                onSearch: search,
                onClear: clearSearch,
                onFocusChange: { focused in
                    if focused {
                        suggest.isOpen = true
                        suggest.update(
                            query: list.text,
                            region: map.region,
                            box: map.box,
                            origin: map.origin?.coordinate,
                            filters: map.filters
                        )
                    } else {
                        suggest.close()
                    }
                },
                onTextChange: { text in
                    if text.isEmpty, list.isSearching {
                        list.clearSearch(in: map.box)
                        map.show(search: nil)
                    }
                    if suggest.isOpen {
                        suggest.update(
                            query: text,
                            region: map.region,
                            box: map.box,
                            origin: map.origin?.coordinate,
                            filters: map.filters
                        )
                    }
                }
            )
            BusinessMapChips(filters: map.filters, findsItems: list.findsItems, onItems: findItems, onChange: apply)
            if let addr = map.searchedAddress, !suggest.isOpen {
                BusinessMapAddressPill(address: addr) { map.clearSearchedAddress() }
                    .padding(.horizontal, Spacing.s3)
            }
        }
        // Grows with the person's text size, but leaves the map most of the screen.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s2)
        // Measured, so the sheet's full rest and the rail follow the person's text size.
        .background {
            GeometryReader { geo in
                Color.clear
                    .onAppear { headerHeight = geo.size.height }
                    .onChange(of: geo.size.height) { _, now in headerHeight = now }
            }
        }
        .overlay(alignment: .top) {
            if suggest.isOpen, !list.findsItems {
                BusinessMapSuggestOverlay(
                    model: suggest,
                    query: list.text,
                    onPickItem: pickSuggestion,
                    onPickRecent: pickRecent,
                    onSubmit: search
                )
                .padding(.top, Spacing.s2 + Spacing.s12 + Spacing.s2)
                .transition(.opacity)
            }
        }
        .overlay(alignment: .bottom) {
            // Moved by its own height under the chips: an alignment guide isn't followed in an overlay's conditional
            // content (as `ReinventedPulseSheet` notes).
            if !suggest.isOpen, list.isSearching, map.rests != searchedAtRest, list.movedAway(from: map.restedBox) {
                BusinessMapSearchThisArea(action: search)
                    .offset(y: 44 + Spacing.s1)
                    .transition(.opacity)
            }
        }
    }

    /// Under the top line and the chips: where the sheet's top stops at full.
    private var topHeight: CGFloat {
        headerHeight
    }

    private var rail: some View {
        BusinessMapRail(map: map)
    }

    /// The sources line, small, over the map.
    @ViewBuilder private var sources: some View {
        if let attribution = map.attribution, map.mode == .pins || map.mode == .cells {
            Text(attribution)
                .pulseFont(sized: 10)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(2)
                .multilineTextAlignment(.trailing)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(RoundedRectangle(cornerRadius: Radii.xs).fill(.regularMaterial))
                .frame(maxWidth: 320, alignment: .trailing)
                .dynamicTypeSize(...DynamicTypeSize.xLarge)
                .accessibilityIdentifier("businessMap.sources")
        }
    }

    // MARK: - The sheet's header and contents

    /// "214 businesses here · 9 on Pantopus".
    private var sheetLine: String {
        if list.findsItems, let searched = list.searched, !list.items.isEmpty {
            return "\(BusinessMapWords.count(list.itemsTotal)) to buy or book for \u{201C}\(searched)\u{201D}"
        }
        if let searched = list.searched {
            // Nothing is counted until the search has answered.
            if list.isEmpty, list.loading { return "Looking for \u{201C}\(searched)\u{201D}\u{2026}" }
            if list.isEmpty, list.failed { return "Couldn\u{2019}t look for \u{201C}\(searched)\u{201D}" }
            let found = list.results.count + (list.listingsTotal ?? list.listings.count)
            let suffix = list.expandedSearch ? " nearby for \u{201C}\(searched)\u{201D}" : " for \u{201C}\(searched)\u{201D}"
            return "\(BusinessMapWords.count(found))\(suffix)"
        }
        switch map.mode {
        case .loading:
            return "Finding businesses\u{2026}"
        case .zoomIn:
            return "Zoom in to see businesses"
        case .cells:
            return "\(BusinessMapWords.count(map.totalInCells)) businesses in view"
        case .pins, .pantopusOnly:
            let total = map.totalHere, on = map.markers.count
            let here = total == 1 ? "1 business here" : "\(BusinessMapWords.count(total)) businesses here"
            return on > 0 ? "\(here) \u{00B7} \(on) on Pantopus" : here
        }
    }

    /// Beside the line: back to the list from a card, or "Couldn’t refresh · Try again".
    @ViewBuilder private var accessory: some View {
        if card != nil {
            Button {
                withAnimation(.snappy(duration: 0.2)) {
                    card = nil
                    map.chosen = nil
                }
            } label: {
                HStack(spacing: Spacing.s1) {
                    Icon(.x, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryTint)
                    // At the accessibility sizes the line beside it needs the room: the ✕ alone, still named.
                    if !typeSize.isAccessibilitySize {
                        Text("All businesses")
                            .pulseFont(sized: 12, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryTint)
                    }
                }
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to all businesses")
            .accessibilityIdentifier("businessMap.closeCard")
        } else if map.couldNotRead {
            Button { map.reread() } label: {
                Text("Couldn\u{2019}t refresh \u{00B7} Try again")
                    .pulseFont(sized: 12, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryTint)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessMap.retry")
        }
    }

    private var listContent: some View {
        BusinessMapListContent(
            map: map,
            list: list,
            card: card,
            actions: actions,
            onPick: { target in
                card = target
                switch target {
                case let .business(marker): map.chosen = .business(marker)
                case let .listing(ref): map.chosen = map.items.first { $0.id == "listing-\(ref.id)" }
                }
            },
            onClearFilters: { apply(BusinessMapEndpoints.Filters()) }
        )
    }

    // MARK: - What the person does

    /// A pin: lit, and its card in the sheet (raised from its peek).
    private func pick(_ item: BusinessMapItem, in _: GeometryProxy, wide: Bool) {
        map.chosen = item
        open(item, wide: wide)
    }

    /// A card of the deck, or a pin: its card in the sheet.
    func open(_ item: BusinessMapItem, wide: Bool = false) {
        withAnimation(.snappy(duration: 0.2)) { card = BusinessMapCardTarget(item) }
        if wide {
            if folded { withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { folded = false } }
        } else if height == .peek {
            withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { height = .half }
        }
    }

    /// The chosen pin glides into the middle of the part of the map left open (above the sheet or the deck).
    private func glide(in geo: GeometryProxy, wide: Bool) {
        guard let item = map.chosen, geo.size.height > 0 else { return }
        let total = geo.size.height
        let top = topHeight / total
        let bottom: CGFloat
        if wide {
            bottom = 1
        } else if height == .peek {
            let peek = ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.peekHeight
            bottom = (total - peek - BusinessMapDeck.height - Spacing.s4) / total
        } else {
            bottom = ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.top(of: height, in: total, fullTop: topHeight) / total
        }
        map.glide(to: item.coordinate, openTop: top, openBottom: max(bottom, top + 0.1))
    }

    func apply(_ filters: BusinessMapEndpoints.Filters) {
        map.apply(filters: filters)
        list.apply(filters: filters, in: map.box)
    }

    /// The "Items nearby" chip. The sheet comes up for what it finds, or to say what to search for.
    private func findItems(_ on: Bool) {
        card = nil
        map.chosen = nil
        list.setFindsItems(on, in: map.box)
        if on, height == .peek { withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { height = .half } }
    }

    func search() {
        suggest.close()
        searchedAtRest = map.rests
        Keyboard.close()
        let trimmed = list.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { suggest.recordRecent(label: trimmed, kind: "query") }
        card = nil
        map.chosen = nil
        list.search(in: map.box)
        if height == .peek { withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { height = .half } }
    }

    private func clearSearch() {
        suggest.close()
        list.clearSearch(in: map.box)
        map.show(search: nil)
    }

    /// The map rested on another area: the list follows it (not zoomed out, where there is no list to read).
    private func followMap() {
        guard let box = map.restedBox else { return }
        list.mapRested(on: box)
        guard map.mode == .pins || map.mode == .pantopusOnly else { return }
        list.follow(box, filters: map.filters)
    }

    private func showSearchOnMap() {
        map.show(search: list.pins(markers: map.markers))
    }
}
