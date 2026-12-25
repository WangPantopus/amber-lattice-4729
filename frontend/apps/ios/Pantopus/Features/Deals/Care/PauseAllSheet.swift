//
//  PauseAllSheet.swift
//  Pantopus
//
//  The question before "Pause all" for someone with deals (`docs/product/deal-agent/design-revision-2.html`, 08A): what
//  will stop, what stays, and what has to be looked at again. "Paused" is said only once the server has confirmed it.
//

import SwiftUI

struct PauseAllSheet: View {
    let viewModel: TakenCareOfViewModel
    let onClose: () -> Void
    @State private var answer: PausePreviewResponse?
    @State private var couldNotRead = false

    private var isBusy: Bool {
        viewModel.isTurning
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Pause all", isBusy: isBusy, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let answer {
                        content(answer)
                    } else if couldNotRead {
                        DealUnread { await read() }
                    } else {
                        DealSkeleton(rows: 2)
                    }
                    if viewModel.pauseFailed {
                        DealCard(title: TakenCareSentences.pauseUnsure, tone: .warning, identifier: "pauseAll.failed")
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollBounceBehavior(.basedOnSize)
            // Stopping never waits for the explanation: without it the button is there all the same.
            if answer != nil || couldNotRead { buttons }
        }
        .background(Theme.Color.appBg)
        .task { await read() }
        .keepsTypedWords(false, isBusy: isBusy)
        .closesOnEscape(enabled: !isBusy, perform: onClose)
        .cardIdealHeight(440)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pauseAll")
    }

    private func content(_ answer: PausePreviewResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: answer.title)
            ForEach(answer.cards, id: \.self) { card in
                DealCard(title: card.title, line: card.line, tone: tone(card.tone), identifier: "pauseAll.card")
            }
            if let note = answer.note { DealNote(text: note) }
        }
    }

    private func tone(_ tone: String?) -> DealCard.Tone {
        switch tone {
        case "warn": .warning
        case "good": .good
        default: .plain
        }
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: viewModel.pauseFailed ? DealWords.tryAgain : answer?.yes ?? "Pause all now",
                isEnabled: NetworkMonitor.shared.isOnline,
                isBusy: isBusy,
                identifier: "pauseAll.yes"
            ) {
                Task { if await viewModel.pauseAll() { onClose() } }
            },
            quiet: DealAct(title: answer?.no ?? "Keep running", isEnabled: !isBusy, identifier: "pauseAll.no", run: onClose),
            why: NetworkMonitor.shared.isOnline ? nil : "You\u{2019}re offline. Nothing is paused yet."
        )
    }

    private func read() async {
        couldNotRead = false
        do {
            answer = try await APIClient.shared.request(DealEndpoints.pausePreview())
        } catch {
            if !Task.isCancelled { couldNotRead = answer == nil }
        }
    }
}
