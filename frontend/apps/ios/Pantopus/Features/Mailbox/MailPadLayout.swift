//
//  MailPadLayout.swift
//  Pantopus
//
//  Small layout pieces the Mail screens share on a big screen (founder,
//  2026-11-23: "take advantage of the iPad screen"; 2026-12-20: the iPhone
//  Duo too). Each is a no-op on phones and the closed Duo, so their layouts
//  stay exactly as drawn there.
//

import SwiftUI

extension View {
    /// Top padding added only while the screen's sections are in two columns (`WideColumns`): lines a column's first
    /// section up with the other column's first card, past that column's overline.
    func mailTopPaddingWhenSplit(_ amount: CGFloat) -> some View {
        modifier(MailTopPaddingWhenSplit(amount: amount))
    }

    /// A bottom bar's content (Save, Continue, Send) on a big screen (an iPad window, the open Duo): no wider than a
    /// form and centered, so it isn't stretched across a big window; its background, put on after this, still runs the screen's width.
    func mailPadBarWidth(_ width: CGFloat = MailPadLayout.barWidth) -> some View {
        modifier(MailPadBarWidth(width: width))
    }

    /// A page of phone-wide cards in a grid (Community mail, Earn's offers, Mail tasks, Home Records): the reading column
    /// leaves it a big screen's width where two cards fit, the open Duo's too, whose column holds only one.
    func mailCardGridWidens() -> some View {
        readableColumnWidens(from: WideLayout.isBigScreen ? WideLayout.minimumScreenWidth : .infinity)
    }

    /// A form or a short column of cards on a big screen: no wider than `width`, centered in the room it has (`alignment`
    /// places what is narrower than that inside it).
    func mailPadFormWidth(_ width: CGFloat = MailPadLayout.formWidth, alignment: Alignment = .center) -> some View {
        modifier(MailPadBarWidth(width: width, alignment: alignment))
    }
}

enum MailPadLayout {
    /// A one-column form or a card by itself on a big screen.
    static let formWidth: CGFloat = 560
    /// A bottom bar's buttons on a big screen: they end where the form above them does.
    static let barWidth: CGFloat = formWidth
    /// A letter's own words in one column on a big screen: a width to read at.
    static let letterWidth: CGFloat = 640
    /// A screen of phone-wide cards (Community mail, Earn's offers, Mail tasks) on an iPad window: as many across as
    /// fit, three at most, so a big window adds margin rather than a fourth narrow card. Its side margins included.
    static let cardScreenWidth: CGFloat = 3 * 340 + 2 * Spacing.s3 + 2 * Spacing.s4
    /// The narrowest page that holds a main column beside a side panel (`MailPadPanelPage`): where two columns start.
    @MainActor static var panelPageWidth: CGFloat {
        WideLayout.minimumScreenWidth
    }

    /// A page in two columns (an offer's ticket beside its actions, Earn's balance beside its history): its content at
    /// most, so a big window adds margin rather than stretching the two.
    static let twoColumnsWidth: CGFloat = 1040
    /// The Mailbox where it has a big screen to itself: two pieces of mail across (`MailPieceGrid`), its margins included.
    static let mailboxWidth: CGFloat = 680
    /// The narrowest piece of mail of two across: the smallest iPhone's content width, zoomed, where the drawings fit.
    static let pieceWidth: CGFloat = 288
    /// How many pieces of mail lie across in a list `width` wide with a big screen to itself, its margins included.
    static func piecesAcross(in width: CGFloat) -> Int {
        let room = min(width, mailboxWidth) - 2 * Spacing.s4
        return max(1, Int((room + Spacing.s4) / (pieceWidth + Spacing.s4)))
    }

    /// The narrowest column of two in a sheet (`MailSheetColumns`): the smallest iPhone's content width, zoomed, where
    /// every section already fits.
    static let sheetColumn: CGFloat = 288
    /// The narrowest of a sheet's rows laid in a grid: two across in every page-wide card (694 to 952 pt) and in the open
    /// Duo's sheet (651 pt), never three, which would break their words.
    static let sheetRow: CGFloat = 304

    /// The heights of a sheet that has `phone`'s on phones, `contentHeight` being what it holds (0 until measured): as tall
    /// as that on the open Duo and in a narrow iPad window, where a short sheet stood half empty or, at half height, hid
    /// its button, and it can be pulled up. A wide iPad window fits its card to the content by itself.
    @MainActor static func sheetDetents(
        contentHeight: CGFloat,
        phone: Set<PresentationDetent> = [.large]
    ) -> Set<PresentationDetent> {
        WideLayout.isBigScreen && contentHeight > 0 ? [.height(contentHeight), .large] : phone
    }
}

/// A sheet's sections in two columns where its card holds them: Apple's page-wide card on an iPad (about 770 pt,
/// `presentationSizingPageFittedOnIPad`) and the open Duo's sheet (about 650 pt, its fold in the gap between the two).
/// Phones, the closed Duo, narrow windows and the largest text sizes keep one column in the written order. It adds no
/// spacing: each section pads its own top, and names its column with `placeColumn(_:order:)`.
struct MailSheetColumns<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        PlaceColumnsLayout(
            splits: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize,
            gap: WideLayout.gap,
            minimumColumn: MailPadLayout.sheetColumn,
            oneColumnWhenOneSided: true,
            oneSidedWidth: MailPadLayout.formWidth
        ) {
            content()
        }
    }
}

/// Where the side panel stands beside a piece of mail (`MailPadPanelPage`).
struct MailPanelPlace: Equatable {
    /// The panel's width, without its margins: a phone's content width, a little more on a big page. Past the iPhone
    /// Duo's fold it is all the room there.
    let width: CGFloat
    /// The Duo's fold where it runs down the page with room on both sides: the piece ends at it and the panel starts past
    /// it. 0 elsewhere.
    let fold: CGFloat
    /// Between the piece and the panel: that fold, or the gap two columns have anywhere.
    let gap: CGFloat
    /// The page's margin each side of the two.
    let margin: CGFloat

    @MainActor init(in page: CGFloat, hinge: PlaceHinge?) {
        margin = WideLayout.margin(in: page)
        if let hinge, let sides = WideLayout.columns(width: page, hinge: hinge), sides.leadingWidth == hinge.minX {
            fold = sides.trailingX - sides.leadingWidth
            width = sides.trailingWidth - margin
        } else {
            fold = 0
            width = page >= 1000 ? 340 : 300
        }
        gap = max(fold, WideLayout.gap)
    }
}

/// A page of mail with a side panel on a big-screen page wide enough, an iPad's or the open iPhone Duo's held sideways:
/// `page` is handed the panel's place, or nil where it keeps one column (phones, the closed Duo, narrow panes and windows,
/// the largest text sizes). Read in layout, so the first pass already picks one. A page keeps one tree for both, each part
/// in its own slot, so that turning an iPad, folding the Duo or opening the menu beside it keeps the place in it.
struct MailPadPanelPage<Page: View>: View {
    /// False where the page has nothing for a panel.
    var hasPanel = true
    @ViewBuilder let page: (_ panel: MailPanelPlace?) -> Page
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    /// The Duo's fold where it runs down the page.
    @State private var hinge: PlaceHinge?

    var body: some View {
        // The Duo keeps the GeometryReader folded too, so folding to a page without the panel keeps the same tree.
        if WideLayout.mayBeBigScreen {
            let minimum = MailPadLayout.panelPageWidth
            let allowed = hasPanel && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
            GeometryReader { proxy in
                page(allowed && proxy.size.width >= minimum ? MailPanelPlace(in: proxy.size.width, hinge: hinge) : nil)
            }
            .readsPlaceHinge($hinge)
            // On the open Duo, whose column has the fold in it, the page asks for the screen's width from the width that
            // holds the piece beside its panel. An iPad's column holds both already.
            .readableColumnWidens(
                from: hasPanel
                    ? WideLayout.columnsWidenFrom(minimum, columnWidth: columnWidth, dynamicTypeSize: dynamicTypeSize)
                    : .infinity
            )
        } else {
            page(nil)
        }
    }
}

/// A piece of mail and what can be done with it in one scroll view: one under the other, or the second in the page's side
/// panel (`MailPadPanelPage`). Each keeps its slot, so the page keeps its place between the two.
struct MailPanelColumns<Piece: View, Aside: View>: View {
    let panel: MailPanelPlace?
    var spacing: CGFloat = Spacing.s4
    /// The widest the piece gets beside the panel, centered in the room it has there.
    var pieceWidth: CGFloat = .infinity
    /// Over the panel, where the piece keeps as much over its first line.
    var panelTop: CGFloat = 0
    @ViewBuilder let piece: () -> Piece
    @ViewBuilder let aside: () -> Aside

    var body: some View {
        if WideLayout.mayBeBigScreen {
            layout {
                VStack(alignment: .leading, spacing: spacing) {
                    piece()
                }
                .frame(maxWidth: panel == nil ? .infinity : pieceWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
                VStack(alignment: .leading, spacing: spacing) {
                    aside()
                }
                // Its own height: a line in it would otherwise stretch to the piece's beside it.
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, panel == nil ? 0 : panelTop)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(width: panel?.width)
            }
        } else {
            VStack(alignment: .leading, spacing: spacing) {
                piece()
                aside()
            }
        }
    }

    private var layout: AnyLayout {
        guard let panel else { return AnyLayout(VStackLayout(alignment: .leading, spacing: spacing)) }
        return AnyLayout(HStackLayout(alignment: .top, spacing: panel.gap))
    }
}

private struct MailTopPaddingWhenSplit: ViewModifier {
    @Environment(\.wideColumnsSplit) private var split
    let amount: CGFloat

    func body(content: Content) -> some View {
        content.padding(.top, split ? amount : 0)
    }
}

private struct MailPadBarWidth: ViewModifier {
    let width: CGFloat
    var alignment: Alignment = .center

    func body(content: Content) -> some View {
        // The same views on every screen (no width asked for on a phone or the closed Duo), so folding keeps what is typed.
        let isBig = WideLayout.isBigScreen
        content
            .frame(maxWidth: isBig ? width : nil, alignment: alignment)
            .frame(maxWidth: isBig ? .infinity : nil)
    }
}
