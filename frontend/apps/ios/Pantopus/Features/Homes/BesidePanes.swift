//
//  BesidePanes.swift
//  Pantopus
//
//  A narrow pane beside the page it goes with on a big screen: the Home calendar's month beside its agenda, a claim's
//  or a task's files beside the one that is open. The narrow pane is as wide as a list beside its opened item
//  (`ListBesideDetailWidth`), so on the open iPhone Duo held sideways it ends at the fold. Phones, the closed Duo and
//  narrow windows get the page alone, which then draws what the pane would have held itself.
//

import SwiftUI

struct BesidePanes<Pane: View, Page: View>: View {
    /// False keeps the page alone at any width (nothing to put beside it).
    var isOn = true
    /// The side the pane stands on. A map stands at the trailing edge, as on the other pages with one.
    var edge: HorizontalEdge = .leading
    /// The pane's share of a window at least 1,300 pt wide (a 13" iPad held sideways); nil keeps a list's width there too.
    var wideShare: CGFloat?
    @ViewBuilder let pane: () -> Pane
    /// `beside` says whether the pane is there, or the page draws its contents itself. A page that is the same view in
    /// both keeps its place through a turn or a fold (the calendar's agenda); one that draws two different trees keeps
    /// what is open and starts it at the top (a file with its list above it, or beside it).
    @ViewBuilder let page: (_ beside: Bool) -> Page

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    var body: some View {
        let allowed = isOn && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let beside = allowed && width >= minimumWidth
        let foldGap = beside ? ListBesideDetailWidth.foldGap(in: width, hinge: hinge) : 0
        HStack(spacing: Spacing.s0) {
            if beside, edge == .leading {
                pane()
                    .frame(width: paneWidth)
                gap(foldGap)
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
            }
            page(beside)
                .frame(maxWidth: .infinity)
            if beside, edge == .trailing {
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
                gap(foldGap)
                pane()
                    .frame(width: paneWidth)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // Side by side the two take the screen's whole width, not the reading column's.
        .readableColumnWidens(from: allowed ? minimumWidth : .infinity)
    }

    /// Over the Duo's fold: what stands past it starts there.
    @ViewBuilder
    private func gap(_ foldGap: CGFloat) -> some View {
        if foldGap > 0 {
            Color.clear.frame(width: foldGap)
        }
    }

    /// A list's width; on the open Duo its side of the fold.
    private var paneWidth: CGFloat {
        let list = ListBesideDetailWidth.list(in: width, hinge: hinge)
        if let hinge, list == hinge.minX {
            return edge == .leading ? list : width - hinge.maxX
        }
        guard let wideShare, width >= 1300 else { return list }
        return max(list, (width * wideShare).rounded())
    }

    /// The narrowest page the two share. Opened beside its list the page is one of three columns, and those want a
    /// phone's width each.
    private var minimumWidth: CGFloat {
        isOpenedBesideList ? 840 : ListBesideDetailWidth.minimumScreenWidth
    }
}
