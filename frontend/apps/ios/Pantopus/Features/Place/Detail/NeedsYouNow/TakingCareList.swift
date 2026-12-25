//
//  TakingCareList.swift
//  Pantopus
//
//  What Pantopus is taking care of, on Today itself: where Today has two columns and the screen is tall enough (an iPad),
//  "Taken care of" stands under "Needs you" with the next few things, each opening its own page, and Pause all. The open
//  Duo sideways is too low for them, and every one-column screen has the line alone.
//

import SwiftUI

struct TakingCareList: View {
    /// "Pantopus is taking care of 3 things", said until the things themselves are here, and while they are paused.
    let words: String
    /// When Today last read its list: the things are read again with it.
    let readAt: Date?
    let isPaused: Bool
    let viewModel: TakenCareOfViewModel
    /// A thing on it, or nil for the page.
    let onOpen: (String?) -> Void

    /// The lowest screen that has room for them.
    static let minimumHeight: CGFloat = 680
    private static let most = 5

    private var rows: [AITakenCareRowDTO] {
        viewModel.page?.comingUp ?? []
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: TakenCareSentences.title, action: viewModel.canTurn ? turn : nil)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                if viewModel.unsure != nil { unsure }
                if rows.isEmpty || isPaused {
                    TakingCareLine(words: words, isPaused: isPaused) { onOpen(nil) }
                        .padding(.horizontal, -Spacing.s1)
                }
                ForEach(rows.prefix(Self.most)) { row in
                    if row.id != rows.first?.id { TakenCareDivider() } else if isPaused { PlaceRowDivider() }
                    TakenCareRow(
                        look: .of(row),
                        title: row.title,
                        line: row.line,
                        isMuted: row.state == "paused",
                        identifier: "today.takingCare.row"
                    ) { onOpen(row.id) }
                }
                if rows.count > Self.most {
                    PlaceRowDivider()
                    more(rows.count - Self.most)
                }
            }
        }
        .task(id: "\(words)|\(readAt?.timeIntervalSince1970 ?? 0)") { await viewModel.load() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.takingCare.list")
    }

    private var turn: TakenCareHeading.Action {
        let paused = viewModel.isPaused
        return TakenCareHeading.Action(
            title: viewModel.isTurning
                ? (paused ? TakenCareSentences.resuming : TakenCareSentences.pausing)
                : (paused ? TakenCareSentences.resume : TakenCareSentences.pauseAll),
            identifier: paused ? "today.takingCare.resume" : "today.takingCare.pauseAll"
        ) {
            guard !viewModel.isTurning else { return }
            if paused { Task { await viewModel.turn(paused: false) } } else { viewModel.asksToPause = true }
        }
    }

    /// "We couldn't tell if that went through." with "Check again", until it is known.
    private var unsure: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(TakenCareSentences.unsure)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            NeedsYouActs(acts: [
                NeedsYouActLabel(
                    title: TakenCareSentences.checkAgain,
                    isMain: true,
                    isBusy: viewModel.isReading,
                    identifier: "today.takingCare.checkAgain"
                ) { Task { await viewModel.checkAgain() } }
            ])
        }
        .padding(.vertical, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.takingCare.unsure")
    }

    private func more(_ count: Int) -> some View {
        Button { onOpen(nil) } label: {
            HStack(spacing: Spacing.s3) {
                Text("\(count) more")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows everything Pantopus is taking care of.")
        .accessibilityIdentifier("today.takingCare.more")
    }
}
