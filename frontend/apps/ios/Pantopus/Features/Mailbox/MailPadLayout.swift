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
    /// A bottom bar's buttons on an iPad.
    static let barWidth: CGFloat = 560
    /// A one-column form on an iPad (Apple's forms keep about this width in a big window).
    static let formWidth: CGFloat = 640
    /// A screen of phone-wide cards (Community mail, Earn's offers, Mail tasks) on an iPad window: as many across as
    /// fit, three at most, so a big window adds margin rather than a fourth narrow card. Its side margins included.
    static let cardScreenWidth: CGFloat = 3 * 340 + 2 * Spacing.s3 + 2 * Spacing.s4
    /// The narrowest page that holds a main column beside a side panel (`MailPadPanelPage`): where a piece's own page
    /// (`MailItemDetailShell`) opens its panel, so its loading picture has the same columns.
    @MainActor static var panelPageWidth: CGFloat {
        WideLayout.minimumScreenWidth
    }

    /// A side panel's width: a phone's content width, a little more on a big page.
    static func panelWidth(in width: CGFloat) -> CGFloat {
        width >= 1000 ? 340 : 300
    }

    /// A page in two columns (an offer's ticket beside its actions, Earn's balance beside its history): its content at
    /// most, so a big window adds margin rather than stretching the two.
    static let twoColumnsWidth: CGFloat = 1040
}

/// A page with a side panel on an iPad page wide enough (`wide`, handed the panel's width), and the phone's layout
/// (`narrow`) everywhere else: phones, the iPhone Duo (a panel at the side would run across its fold), narrow panes and
/// windows, and the largest text sizes. Read in layout, so the first pass already picks one.
struct MailPadPanelPage<Wide: View, Narrow: View>: View {
    /// The narrowest page that holds the main column beside the panel.
    var minimumWidth: CGFloat = MailPadLayout.panelPageWidth
    @ViewBuilder let wide: (_ panelWidth: CGFloat) -> Wide
    @ViewBuilder let narrow: () -> Narrow
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if WideLayout.isPad, !dynamicTypeSize.isAccessibilitySize {
            GeometryReader { proxy in
                if proxy.size.width >= minimumWidth {
                    wide(MailPadLayout.panelWidth(in: proxy.size.width))
                } else {
                    narrow()
                }
            }
        } else {
            narrow()
        }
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
