//
//  MailPieceGrid.swift
//  Pantopus
//
//  The mail two across where the Mailbox has a big screen to itself: the
//  open iPhone Duo held upright, an iPad mini upright, a narrower iPad
//  window. Each piece keeps about a phone's width there instead of being
//  drawn as wide as the screen. In the column beside an open piece, on
//  phones, on the closed Duo and at the largest text sizes the mail lies one
//  under another, as drawn.
//

import SwiftUI

/// A list of mail in as many columns as fit: its pieces, and their days (`mailDay`).
struct MailPieceGrid<Content: View>: View {
    var spacing: CGFloat = Spacing.s4
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if WideLayout.mayBeBigScreen {
            LazyVGrid(columns: columns, alignment: .leading, spacing: spacing, content: content)
        } else {
            LazyVStack(alignment: .leading, spacing: spacing, content: content)
        }
    }

    private var columns: [GridItem] {
        if dynamicTypeSize.isAccessibilitySize { return [GridItem(.flexible(), alignment: .topLeading)] }
        return WideLayout.gridColumns(
            phone: 1, minimum: MailPadLayout.pieceWidth, spacing: Spacing.s4, alignment: .topLeading
        )
    }
}

/// A day's mail in a `MailPieceGrid`: its title across the columns, then its pieces. In a phone's list the title and
/// the pieces are rows one after another.
@MainActor
@ViewBuilder
func mailDay(title: some View, @ViewBuilder pieces: () -> some View) -> some View {
    if WideLayout.mayBeBigScreen {
        Section {
            pieces()
        } header: {
            title.frame(maxWidth: .infinity, alignment: .leading)
        }
    } else {
        title
        pieces()
    }
}
