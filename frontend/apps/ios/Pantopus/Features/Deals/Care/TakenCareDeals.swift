//
//  TakenCareDeals.swift
//  Pantopus
//
//  The deal agent's part of "Taken care of" (`docs/product/deal-agent/02-pilot-contract.md`, section 11): how much there is
//  before anything is chosen, the row for "Find work for me", and the pages that open from there.
//

import SwiftUI

/// Beside the list before anything is chosen: how much there is. A deal's terms are private, so none opens by itself.
struct TakenCareOverview: View {
    let page: AITakenCareOfResponse?

    var body: some View {
        if let page, page.deals {
            BesideListNote(
                icon: .sparkles,
                title: TakenCareSentences.title,
                line: TakenCareSentences.pick,
                counts: [
                    BesideListNote.Count(label: TakenCareSentences.comingUp, value: page.comingUp.count),
                    BesideListNote.Count(label: TakenCareSentences.doneToday, value: page.doneToday.count),
                    BesideListNote.Count(label: TakenCareSentences.off, value: page.off.count)
                ],
                identifier: "takenCare.overview"
            )
        } else {
            Color.clear
        }
    }
}

/// "Find work for me", under what runs.
struct TakenCareFindWork: View {
    let onOpen: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(
                // A way to begin, not one that runs: those have the wrench.
                look: NeedsYouLook(.plus, Theme.Color.primaryInk, Theme.Color.primary100),
                title: TakenCareSentences.findWork,
                identifier: "takenCare.findWork",
                onOpen: onOpen
            )
        }
        .padding(.top, Spacing.s5)
    }
}

extension AITakenCareRowDTO {
    /// The button on a row that is off. A deal of a kind this version doesn't know isn't started again from here: its page
    /// says what can be done.
    var ownButton: Control? {
        let isKnown = ["deal_work", "deal_bids"].contains(kind)
        return buttons.first { $0.onRow == true && $0.known != .dealTalk && ($0.known != .dealResume || isKnown) }
    }
}

extension AITakenCareRowDTO {
    /// "See the settled terms", on a deal that waits for a bid or a booking.
    var settledButton: Control? {
        buttons.first { $0.onRow == true && $0.known == .dealTalk }
    }
}

/// "Find work for me" over the list, and a deal's terms read once more before it starts again.
struct TakenCareDealPages: ViewModifier {
    let viewModel: TakenCareOfViewModel
    @Binding var work: OpenedPage?
    @Binding var reviewing: DealReviewModel?
    /// Its terms are to be changed: the row whose page does that.
    let onChange: (String) -> Void

    func body(content: Content) -> some View {
        content
            .navigationDestination(item: $work) { _ in
                FindWorkScreen { work = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage("work")
            }
            .onChange(of: work) { before, after in if before != nil, after == nil { Task { await viewModel.load() } } }
            .sheet(item: $reviewing) { model in
                DealReviewSheet(
                    model: model,
                    onStarted: {
                        reviewing = nil
                        Task { await viewModel.load() }
                    },
                    onChange: {
                        reviewing = nil
                        if let row = viewModel.row(dealId: model.dealId) { onChange(row.id) }
                    },
                    onClose: { reviewing = nil }
                )
            }
    }
}
