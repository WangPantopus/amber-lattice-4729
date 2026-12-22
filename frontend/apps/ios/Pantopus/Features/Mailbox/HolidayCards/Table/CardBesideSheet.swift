//
//  CardBesideSheet.swift
//  Pantopus
//
//  A card beside the sheet that goes with it, on a big screen: the card being answered beside the reply
//  (`CardTableReplySheet`), and the card that goes on beside who gets it next (`CardTablePassOnPage`).
//

import SwiftUI

/// The card's page and the sheet's, in the room a screen has. On the open Duo held sideways, flat or half folded, the
/// card is on the left page and the sheet on the right, with nothing across the fold. In an iPad window from the width
/// that holds a form beside what it makes, the two lie next to each other, half the window each and no larger than the
/// writing desk's sides. Nil where the sheet has the screen to itself, as on a phone.
struct CardBesideSheet {
    let cardWidth: CGFloat
    /// The card's page, the card's margins with it.
    let cardPage: CGFloat
    /// The sheet's page, its margins with it.
    let sheetPage: CGFloat
    /// The two are the open Duo's pages.
    let isBook: Bool

    /// The sheet's margins on its page. In the book it starts past the fold, which Apple keeps 20 pt clear each side of
    /// the hinge.
    var sheetMargins: EdgeInsets {
        EdgeInsets(top: 0, leading: isBook ? Spacing.s5 : Spacing.s4, bottom: 0, trailing: Spacing.s4)
    }

    /// The card's margins on its page, both sides together.
    private static let cardMargins: CGFloat = 48
    /// The narrowest page for the sheet: a phone's.
    private static let narrowestSheetPage: CGFloat = 375

    /// `sheet`: the sheet's widest, without its margins.
    @MainActor
    init?(geo: GeometryProxy, sheet: CGFloat, dynamicTypeSize: DynamicTypeSize) {
        let size = geo.size
        if case let .sideways(hingeX, _) = CardTableFoldReader.fold(geo, insets: EdgeInsets()) {
            isBook = true
            // By the height there is: over the keyboard the card gets smaller and stays whole.
            cardWidth = Self.card(page: hingeX, height: size.height)
            cardPage = hingeX
            sheetPage = max(0, size.width - hingeX)
        } else if WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize,
                  size.width >= WizardWideLayout.minimumScreenWidth {
            isBook = false
            sheetPage = min(sheet + 2 * Spacing.s4, max(Self.narrowestSheetPage, size.width / 2))
            // By the window's height, so the keyboard leaves the card where it is.
            cardWidth = Self.card(page: size.width - sheetPage, height: AppWindow.height ?? size.height)
            cardPage = cardWidth + Self.cardMargins
        } else {
            return nil
        }
    }

    /// Inside the page's margins and under the Close strip.
    @MainActor
    private static func card(page: CGFloat, height: CGFloat) -> CGFloat {
        max(140, min(page - cardMargins, (height - 80) / 1.2, HolidayCardWriteDesk.largest))
    }
}
