//
//  TakingCareList.swift
//  Pantopus
//
//  What Pantopus is taking care of, on Today itself: where Today has two columns and the screen is tall enough (an iPad),
//  the line under "Needs you" is followed by the next few things, each opening its own page. The open Duo sideways is too
//  low for them, and every one-column screen keeps the line alone.
//

import SwiftUI

struct TakingCareList: View {
    let words: String
    let isPaused: Bool
    let viewModel: TakenCareOfViewModel
    /// A thing on it, or nil for the page.
    let onOpen: (String?) -> Void

    /// The lowest screen that has room for them.
    static let minimumHeight: CGFloat = 680
    private static let most = 4

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakingCareLine(words: words, isPaused: isPaused) { onOpen(nil) }
                .padding(.horizontal, -Spacing.s1)
            ForEach(Array((viewModel.page?.comingUp ?? []).prefix(Self.most))) { row in
                PlaceRowDivider()
                TakenCareRow(
                    look: .of(row.kind),
                    title: row.title,
                    line: row.line,
                    isMuted: row.state == "paused",
                    identifier: "today.takingCare.row"
                ) { onOpen(row.id) }
            }
        }
        .task(id: words) { await viewModel.load() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.takingCare.list")
    }
}
