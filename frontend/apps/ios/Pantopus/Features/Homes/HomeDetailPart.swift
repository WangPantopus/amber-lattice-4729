//
//  HomeDetailPart.swift
//  Pantopus
//
//  A Home item's page on a big screen: its summary and button in a side panel, the rest beside it
//  (`ContentDetailShell.headerBeside()`). A part that reads better in the panel is written in both places, the header
//  (`.panel`: shown while the page has its side panel) and the body (`.page`: shown while it doesn't), and shows in one
//  of them. Phones, the closed Duo and narrow windows show the `.page` ones, so their page is as before.
//

import SwiftUI

struct HomeDetailPart<Content: View>: View {
    enum Place { case panel, page }

    let place: Place
    @ViewBuilder let content: () -> Content
    @Environment(\.contentDetailIsBeside) private var isBeside

    init(_ place: Place, @ViewBuilder content: @escaping () -> Content) {
        self.place = place
        self.content = content
    }

    var body: some View {
        if isBeside == (place == .panel) {
            content()
        }
    }
}
