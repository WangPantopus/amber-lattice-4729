//
//  ListBesideDetail.swift
//  Pantopus
//
//  A list and the item opened from it side by side on a big screen (the big
//  screens build, founder 2026-12-20: "their big screens are there for a
//  reason"), as Messages and Mail do: the list keeps its column on the leading
//  side and the opened item fills the rest, so going through a list doesn't
//  mean going back and forth. On the open iPhone Duo held sideways the list
//  ends at the fold and the item takes the other side. Where the two don't fit
//  (phones, the closed Duo, the open Duo upright, a narrow iPad window, the
//  accessibility text sizes) it is the list alone, and a tap pushes the item as
//  it always did. Turning or folding to a narrow screen hands the opened item
//  back to the caller to push, so the item stays open; it is made anew there,
//  so its own scroll and typing start over.
//
//  For any list screen pushed in a tab's stack (`ListOfRowsView` uses it
//  through `opensBeside(_:)`). The opened item is a plain view, not a pushed
//  screen: anything it opens still pushes onto the tab's stack, over both.
//

import SwiftUI

/// A list with the opened item beside it where both fit, else the list alone.
struct ListBesideDetail<Item: Hashable, ListContent: View, Detail: View, Placeholder: View>: View {
    @Binding private var opened: Item?
    private let pushWhenNarrow: ((Item) -> Void)?
    private let list: (_ beside: Bool) -> ListContent
    private let detail: (Item) -> Detail
    private let placeholder: () -> Placeholder

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    /// - Parameters:
    ///   - opened: the item open beside the list; set it from a row's tap where `list` is told `beside`.
    ///   - pushWhenNarrow: called with the opened item when the screen narrows to the list alone (a turn, a fold, a
    ///     narrower window), to push it as a tap there would; the item is closed beside the list first.
    ///   - list: the list; `beside` says whether a tap opens beside it (set `opened`) or pushes as before.
    ///   - detail: the opened item. It is told `\.isOpenedBesideList` so a screen hides its own Back.
    ///   - placeholder: beside the list while nothing is open (a short "Pick a …" note).
    init(
        opened: Binding<Item?>,
        pushWhenNarrow: ((Item) -> Void)? = nil,
        @ViewBuilder list: @escaping (_ beside: Bool) -> ListContent,
        @ViewBuilder detail: @escaping (Item) -> Detail,
        @ViewBuilder placeholder: @escaping () -> Placeholder
    ) {
        _opened = opened
        self.pushWhenNarrow = pushWhenNarrow
        self.list = list
        self.detail = detail
        self.placeholder = placeholder
    }

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let beside = allowed && width >= ListBesideDetailWidth.minimumScreenWidth
        HStack(spacing: Spacing.s0) {
            list(beside)
                .frame(width: beside ? ListBesideDetailWidth.list(in: width, hinge: hinge) : nil)
                .frame(maxWidth: beside ? nil : .infinity)
            if beside {
                let foldGap = ListBesideDetailWidth.foldGap(in: width, hinge: hinge)
                if foldGap > 0 {
                    // Over the Duo's fold: the opened item starts past it.
                    Color.clear.frame(width: foldGap)
                }
                Divider().background(Theme.Color.appBorderSubtle)
                Group {
                    if let opened {
                        detail(opened)
                            .id(opened)
                            .environment(\.isOpenedBesideList, true)
                    } else {
                        placeholder()
                            .centeredClearOfFold()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.Color.appBg)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // The two take the screen's whole width, not the reading column's.
        .readableColumnWidens(from: allowed ? ListBesideDetailWidth.minimumScreenWidth : .infinity)
        .onChange(of: beside) { wasBeside, isBeside in
            guard wasBeside, !isBeside, let item = opened else { return }
            opened = nil
            pushWhenNarrow?(item)
        }
    }
}

/// The widths `ListBesideDetail` lays out with.
enum ListBesideDetailWidth {
    /// The narrowest list column: a little narrower than a phone, as Messages' list.
    static let minimumList: CGFloat = 320
    /// The narrowest opened item: the narrowest iPhone's width.
    static let minimumDetail: CGFloat = 375
    /// The narrowest screen that holds both, with a little room: an iPad mini upright (744 pt) and the open Duo held
    /// sideways (867 pt inside its side strip) do; the open Duo upright (669 pt) and a third of an iPad don't.
    static let minimumScreenWidth: CGFloat = 720

    /// The list column in a screen this wide: up to the Duo's fold where it runs down the screen and leaves both sides
    /// room, else about a phone's width, a little more on a big window.
    static func list(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        let widest = width - minimumDetail
        if let hinge, hinge.minX >= minimumList, width - hinge.maxX >= minimumDetail - 40 {
            return min(hinge.minX, widest)
        }
        let ideal: CGFloat = width >= 1100 ? 400 : 360
        return max(minimumList, min(ideal, widest))
    }

    /// The room between a list that ends at the Duo's fold and the opened item: the fold itself; none elsewhere.
    static func foldGap(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        guard let hinge, list(in: width, hinge: hinge) == hinge.minX else { return 0 }
        return hinge.maxX - hinge.minX
    }
}

extension EnvironmentValues {
    /// This screen is open beside the list it was opened from (`ListBesideDetail`): it hides its own Back, since the
    /// list is right there.
    @Entry var isOpenedBesideList = false
}
