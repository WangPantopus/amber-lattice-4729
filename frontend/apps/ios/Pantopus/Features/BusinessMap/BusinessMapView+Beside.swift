//
//  BusinessMapView+Beside.swift
//  Pantopus
//
//  The business map from 700 pt on: the list beside the map, and what stands over the part of the map it leaves.
//

import SwiftUI

extension BusinessMapView {
    /// The list as a panel under the search box and the chips; over the map beside it "Search this area", the rail and
    /// the sources.
    @ViewBuilder
    func besideMap(_ sides: BusinessMapSides) -> some View {
        // On the Duo the search box and the chips end at the fold: the map's side starts at its top.
        let top = sides.isClearOnTop ? Spacing.s2 : topHeight
        BusinessMapPanel(
            folded: $map.listPutAway,
            width: sides.panel,
            top: topHeight + Spacing.s1,
            line: sheetLine,
            accessory: accessory,
            content: listContent,
            header: header(beside: sides)
        )
        if isAwayFromSearch {
            BusinessMapSearchThisArea(action: search)
                .padding(.top, top + (sides.isClearOnTop ? 2 : Spacing.s1))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.leading, sides.topOpens(putAway: map.listPutAway))
                .transition(.opacity)
        }
        rail
            .padding(.top, top)
            .padding(.trailing, Spacing.s2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        sources
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
    }

    /// The list beside the map where the window has room for both; nil where it is a sheet over the map.
    func sides(in geo: GeometryProxy) -> BusinessMapSides? {
        guard ReinventedPulseColumns.fits(width: geo.size.width) else { return nil }
        return BusinessMapSides(size: geo.size, insets: geo.safeAreaInsets, hinge: hinge)
    }

    /// How the list and the map share the window, as it is now.
    func sidesChanged(from before: BusinessMapSides?, to now: BusinessMapSides?, in geo: GeometryProxy) {
        map.openPart = openPart(in: geo, beside: now)
        map.sides = now
        if before != now, let there = map.flyAroundAgain() { list.arrivalMoved(to: there) }
        if (before == nil) != (now == nil) { changedSides = true }
    }

    /// The Duo was opened or turned, or a window made narrow, with a business picked: its pin would stand under the list,
    /// which is on another side now. Once the map has come to rest, the pin glides into the part left open. A map the
    /// person has moved since stays where they left it.
    func bringPickedBack(in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        guard changedSides else { return }
        changedSides = false
        if !map.position.positionedByUser { glide(to: map.chosen?.coordinate, in: geo, beside: sides) }
    }

    /// The list has something to show: the sheet comes up from its peek, the panel back from the window's edge.
    func raiseList() {
        guard height == .peek || map.listPutAway else { return }
        withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) {
            if height == .peek { height = .half }
            if map.listPutAway { map.listPutAway = false }
        }
    }

    /// How tall the suggestions may be on a big screen: from under the search box to the keyboard. nil on a phone,
    /// whose card has a height of its own.
    var suggestRoom: CGFloat? {
        guard WideLayout.isBigScreen, let roomAboveKeyboard else { return nil }
        return max(roomAboveKeyboard - Self.suggestTop - Spacing.s3, 120)
    }

    /// Under the search box.
    static var suggestTop: CGFloat {
        Spacing.s2 + Spacing.s12 + Spacing.s2
    }
}
