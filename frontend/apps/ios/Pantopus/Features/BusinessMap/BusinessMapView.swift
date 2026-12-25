//
//  BusinessMapView.swift
//  Pantopus
//
//  The business map (founder, 2026-12-09: "reference the map of the Pulse screen, basically we want the same, just
//  here for businesses"; build contract §1). The map is the screen, laid out as the Pulse map is: the side menu button
//  and the search box on one line at the top, one row of chips under it, the list as the Pulse sheet with its three
//  rests (peek, half, full) that moves only by its header (`ReinventedPulseSheet`, reused as it is), locate and zoom
//  at the right edge, and at peek the deck of cards, one per business. A pin's card opens in the sheet. From 700 pt
//  wide the list is a panel at the left, 380 pt wide (on the open Duo as wide as its side of the fold), that folds away
//  (`BusinessMapView+Beside`). Opened from the side menu's "Discover businesses" while the server switch
//  `business_map` is on.
//

import MapKit
import SwiftUI

struct BusinessMapView: View {
    typealias Height = ReinventedPulseView.Height

    let actions: BusinessMapActions
    /// What the door that opened the map asked for; nil opens where it was left.
    var opening: BusinessMapOpening?
    /// Back to the screen that opened the map (the map takes an edge swipe itself); nil when nothing is under it.
    var onBack: (@MainActor () -> Void)?

    /// `opening` was followed: coming back from a business's page doesn't follow it again.
    @State var openedAsAsked = false
    @State var map: BusinessMapModel
    @State var list = BusinessMapListModel()
    @State var suggest = BusinessMapSuggestModel()
    @State var height: Height = .half
    /// Whose card the sheet shows (nil: the list).
    @State var card: BusinessMapCardTarget?
    /// "Suggest it" is open. Kept here: past 700 pt the list is another one, and what was typed would go with the first.
    @State private var suggestingBusiness = false
    /// The open Duo's fold, down this view.
    @State private var hinge: PlaceHinge?
    /// How high the window is above the keyboard, for the suggestions of a big screen.
    @State var roomAboveKeyboard: CGFloat?
    /// Opened on a place, the map is drawn once it knows how much of it the list leaves open.
    @State var aimed: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The map's rest count when the search was made: "Search this area" shows only once the person has moved the map
    /// since (a glide to a chosen card is not a rest of theirs, nor the flight to a widened search's closest match).
    @State var searchedAtRest = 0
    /// Where the map is flying to by itself: a widened search's closest match.
    @State var widenedTo: CLLocationCoordinate2D?
    /// The top line and the chips, as drawn (taller with a larger text size).
    @State private var headerHeight: CGFloat = Spacing.s2 + Spacing.s12 + Spacing.s2 + 52 + Spacing.s2

    init(actions: BusinessMapActions, opening: BusinessMapOpening? = nil, onBack: (@MainActor () -> Void)? = nil) {
        self.actions = actions
        self.opening = opening
        self.onBack = onBack
        // Opened on one place, the map is at its pin and its card is up from the first frame.
        let place = opening?.listing
        _map = State(initialValue: BusinessMapModel(opening: place))
        _card = State(initialValue: place.map(BusinessMapCardTarget.listing))
        _aimed = State(initialValue: place?.coordinate == nil)
    }

    var body: some View {
        GeometryReader { geo in
            let sides = ReinventedPulseColumns.fits(width: geo.size.width)
                ? BusinessMapSides(size: geo.size, insets: geo.safeAreaInsets, hinge: hinge)
                : nil
            ZStack(alignment: .top) {
                if aimed {
                    BusinessMapMap(map: map, onPick: pick)
                        .ignoresSafeArea()
                }
                if let sides {
                    besideMap(sides)
                } else {
                    overMap(in: geo)
                }
            }
            .onChange(of: sides, initial: true) { before, now in sidesChanged(from: before, to: now, in: geo) }
            .onChange(of: map.mapSize) { before, _ in resized(from: before, in: geo, beside: sides) }
            // Opened on a place: its pin is in the part the list leaves open from the first frame.
            .onAppear { aim(in: geo, beside: sides) }
            .onChange(of: map.chosen?.id) { _, _ in glide(to: map.chosen?.coordinate, in: geo, beside: sides) }
            .onChange(of: map.searchedAddress) { _, now in
                if let now, now.isAddress { glide(to: now.coordinate, in: geo, beside: sides) }
            }
            .onChange(of: map.arrivals) { _, _ in keepInSight(in: geo, beside: sides) }
            .onChange(of: list.expandedNonce) { _, _ in flyToClosest(in: geo, beside: sides) }
            // What was in the middle would stand under the list, which is on another side now.
            .onChange(of: map.stops) { _, _ in map.bringBack() }
        }
        .readsPlaceHinge($hinge)
        // Typing in the search box at the top moves nothing: the sheet and the map stay where they are.
        .ignoresSafeArea(.keyboard, edges: .bottom)
        // Around that, the window ends at the keyboard.
        .background {
            Color.clear.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { roomAboveKeyboard = $0 }
        }
        .task { await openAsAsked() }
        .onChange(of: map.rests) { _, _ in
            followMap()
            restAtClosest()
        }
        .onChange(of: map.mode) { _, _ in followMap() }
        // A search's answer: the map shows its results.
        .onChange(of: list.searched) { _, _ in showSearchOnMap() }
        .onChange(of: list.listings) { _, _ in showSearchOnMap() }
        .onChange(of: list.results) { _, _ in showSearchOnMap() }
        .onChange(of: list.items) { _, _ in showSearchOnMap() }
        // Where its businesses on Pantopus stand is read with the map's own markers (a widened search's, after the flight).
        .onChange(of: map.markers) { _, _ in if list.searched != nil { showSearchOnMap() } }
        // A business's card opened (a pin, a card of the deck, a row of the list): once per opening, for its funnel.
        .onChange(of: card?.id) { _, _ in
            if case let .business(marker) = card {
                BusinessBeacon.send(.mapCardOpen, businessId: marker.businessUserId, source: .businessMap)
            }
        }
        .sheet(isPresented: $suggestingBusiness) { BusinessMapSuggestSheet(initialName: list.searched, near: map.regionCenter) }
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
        header()
            .background(height == .full ? Theme.Color.appBg : Color.clear)
    }

    /// The top line, the chips under it, optional located-address pill, autocomplete overlay, and "Search this area"
    /// (beside the list it stands over the map: `besideMap`).
    func header(beside sides: BusinessMapSides? = nil) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            BusinessMapTopLine(
                list: list,
                map: map,
                onSearch: submit,
                onClear: clearSearch,
                onFocusChange: handleSuggestFocus,
                onTextChange: handleSuggestText,
                typesAgain: suggest.notFound,
                onBack: onBack
            )
            .frame(maxWidth: sides?.line, alignment: .leading)
            BusinessMapChips(filters: map.filters, findsItems: list.findsItems, onItems: findItems, onChange: apply)
                .frame(maxWidth: sides?.chips, alignment: .leading)
            if let addr = map.searchedAddress, !suggest.isOpen {
                BusinessMapAddressPill(address: addr) { map.clearSearchedAddress() }
                    .padding(.horizontal, Spacing.s3)
                    .frame(maxWidth: sides?.line, alignment: .leading)
            }
        }
        // Grows with the person's text size, but leaves the map most of the screen.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s2)
        // Measured, so the sheet's full rest and the rail follow the person's text size. The bar over the map leaves as the
        // one beside the list comes (an iPad's first moments): its last word is a height of nothing, which put the list's
        // own top line under the search box.
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if $0 > 0 { headerHeight = $0 } }
        // From the top: the card first asks for more height than it takes, and a frame would centre it in that.
        .overlay(alignment: .topLeading) { suggestOverlay.frame(maxWidth: sides?.line, alignment: .top) }
        .overlay(alignment: .bottom) {
            // Moved by its own height under the chips: an alignment guide isn't followed in an overlay's conditional
            // content (as `ReinventedPulseSheet` notes).
            if sides == nil, isAwayFromSearch {
                BusinessMapSearchThisArea(action: search)
                    .offset(y: 44 + Spacing.s1)
                    .transition(.opacity)
            }
        }
    }

    /// A search's results are shown and the person has moved the map off the area searched.
    var isAwayFromSearch: Bool {
        !suggest.isOpen && list.isSearching && map.rests != searchedAtRest && list.movedAway(from: map.restedBox)
    }

    /// Under the top line and the chips: where the sheet's top stops at full.
    var topHeight: CGFloat {
        headerHeight
    }

    var rail: some View {
        BusinessMapRail(map: map)
    }

    /// The sources line, small, over the map.
    @ViewBuilder var sources: some View {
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
    var sheetLine: String {
        if list.findsItems, let searched = list.searched, !list.items.isEmpty {
            return "\(BusinessMapWords.count(list.itemsTotal)) to buy or book for \u{201C}\(searched)\u{201D}"
        }
        if let searched = list.searched {
            // Nothing is counted until the search has answered.
            if list.isEmpty, list.loading { return "Looking for \u{201C}\(searched)\u{201D}\u{2026}" }
            if list.isEmpty, list.failed { return "Couldn\u{2019}t look for \u{201C}\(searched)\u{201D}" }
            let found = list.results.count + (list.listingsTotal ?? list.listings.count)
            let suffix = list.expandedSearch ? " farther away for \u{201C}\(searched)\u{201D}" : " for \u{201C}\(searched)\u{201D}"
            return "\(BusinessMapWords.count(found))\(suffix)"
        }
        if let waiting = list.waitingWords { return "Zoom in to look for \u{201C}\(waiting)\u{201D}" }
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
    @ViewBuilder var accessory: some View {
        if card != nil {
            Button {
                list.forgetPicked()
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
                .pointerHighlightsWords()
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
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessMap.retry")
        }
    }

    var listContent: some View {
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
            onClearFilters: { apply(BusinessMapEndpoints.Filters()) },
            onSuggest: { suggestingBusiness = true }
        )
    }

    // MARK: - What the person does

    /// A pin: lit, and its card in the sheet (raised from its peek).
    private func pick(_ item: BusinessMapItem) {
        map.chosen = item
        open(item)
    }

    /// A card of the deck, or a pin: its card in the sheet.
    func open(_ item: BusinessMapItem) {
        if item.name != list.pickedName { list.forgetPicked() }
        withAnimation(.snappy(duration: 0.2)) { card = BusinessMapCardTarget(item) }
        raiseList()
    }

    /// The part of the map left open, above the sheet or the deck, or under the top line beside the list, as fractions of
    /// its height.
    func openPart(in geo: GeometryProxy, beside sides: BusinessMapSides?) -> (top: CGFloat, bottom: CGFloat) {
        let total = geo.size.height
        let top = topHeight / total
        let bottom: CGFloat
        if let sides {
            // The map runs on under the window's own margins.
            let inset = geo.safeAreaInsets
            return (sides.isClearOnTop ? 0 : (inset.top + topHeight) / (total + inset.top + inset.bottom), 1)
        } else if height == .peek {
            let peek = ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.peekHeight
            bottom = (total - peek - BusinessMapDeck.height - Spacing.s4) / total
        } else {
            bottom = ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.top(of: height, in: total, fullTop: topHeight) / total
        }
        return (top, max(bottom, top + 0.1))
    }

    func apply(_ filters: BusinessMapEndpoints.Filters) {
        map.apply(filters: filters)
        list.apply(filters: filters, in: map.box)
    }

    /// The "Items nearby" chip. The sheet comes up for what it finds, or to say what to search for.
    private func findItems(_ on: Bool) {
        card = nil
        map.chosen = nil
        list.forgetPicked()
        // First, so what is looked for is in the part of the map the list leaves.
        if on { raiseList() }
        list.setFindsItems(on, in: map.box)
    }

    /// The map rested on another area: the list follows it (not zoomed out, where there is no list to read).
    private func followMap() {
        guard let box = map.restedBox else { return }
        list.mapRested(on: box, byHand: map.position.positionedByUser)
        guard map.mode == .pins || map.mode == .pantopusOnly else { return }
        list.follow(box, filters: map.filters)
    }

    private func showSearchOnMap() {
        map.show(search: list.pins(markers: map.markers))
    }
}
