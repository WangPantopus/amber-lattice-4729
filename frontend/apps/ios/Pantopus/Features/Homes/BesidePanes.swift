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
            if beside {
                pane()
                    .frame(width: ListBesideDetailWidth.list(in: width, hinge: hinge))
                if foldGap > 0 {
                    // Over the Duo's fold: the page starts past it.
                    Color.clear.frame(width: foldGap)
                }
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
            }
            page(beside)
                .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // Side by side the two take the screen's whole width, not the reading column's.
        .readableColumnWidens(from: allowed ? minimumWidth : .infinity)
    }

    /// The narrowest page the two share. Opened beside its list the page is one of three columns, and those want a
    /// phone's width each.
    private var minimumWidth: CGFloat {
        isOpenedBesideList ? 840 : ListBesideDetailWidth.minimumScreenWidth
    }
}
