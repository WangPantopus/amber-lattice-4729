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

    /// How the list and the map share the window, as it is now.
    func sidesChanged(from before: BusinessMapSides?, to now: BusinessMapSides?, in geo: GeometryProxy) {
        if before != now { changedSides = map.middle.map { ($0, Date()) } }
        map.openPart = openPart(in: geo, beside: now)
        map.sides = now
        flyThereAgain()
    }

    /// The map was drawn at another size: with the list still a sheet too, the Duo opened to be held upright.
    func resized(from before: CGSize, in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        if WideLayout.mayBeBigScreen, before.width > 0 {
            changedSides = map.middle.map { ($0, Date()) }
            map.openPart = openPart(in: geo, beside: sides)
        }
        flyThereAgain()
    }

    /// The list's side of the window, and the map's own size, are known one after the other as the screen is laid out: a
    /// search made elsewhere in the app can have set the map off by then, and waits for the area it goes to.
    func flyThereAgain() {
        if let there = map.flyAroundAgain() { list.arrivalMoved(to: there) }
    }

    /// The Duo was opened or turned, or a window made wider or narrower: what was in the middle would stand under the
    /// list, which is on another side now. Once the map has come to rest at its new size, the picked pin, or else what was
    /// in the middle, moves into the part left open. A rest long after is one of the person's own.
    func bringBack(in geo: GeometryProxy, beside sides: BusinessMapSides?) {
        guard let changed = changedSides else { return }
        changedSides = nil
        guard changed.at.timeIntervalSinceNow > -2 else { return }
        if let chosen = map.chosen, !map.position.positionedByUser {
            glide(to: chosen.coordinate, in: geo, beside: sides)
        } else {
            map.bringBack(changed.middle)
        }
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
