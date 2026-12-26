//
//  PauseAllSheet.swift
//  Pantopus
//
//  The question before "Pause all" for someone with deals (`docs/product/deal-agent/design-revision-2.html`, 08A): what
//  will stop, what stays, and what has to be looked at again. "Paused" is said only once the server has confirmed it. The button stands
//  above what stays (`17-review-screens.html`, 83B): the list has no limit, and stopping never waits for scrolling.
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
                        DealHeading(text: answer.title)
                        // Something that is said in one sentence, not a card to open.
                        if let what = answer.cards.first {
                            DealNote(text: [what.title + ".", what.line].compactMap(\.self).joined(separator: " "))
                                .accessibilityIdentifier("pauseAll.what")
                        }
                    } else if couldNotRead {
                        DealUnread { await read() }
                    } else {
                        DealSkeleton(rows: 2)
                    }
                    if viewModel.pauseFailed {
                        DealCard(title: TakenCareSentences.pauseUnsure, tone: .warning, identifier: "pauseAll.failed")
                    }
                    // Stopping never waits for the explanation: without it the button is there all the same.
                    if answer != nil || couldNotRead { buttons }
                    if let answer { stays(answer) }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollBounceBehavior(.basedOnSize)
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

    @ViewBuilder
    private func stays(_ answer: PausePreviewResponse) -> some View {
        let cards = Array(answer.cards.dropFirst())
        if !cards.isEmpty { DealOverline(text: "What stays") }
        ForEach(cards, id: \.self) { card in
            DealCard(
                title: card.title,
                line: card.line,
                leads: card.link == nil ? nil : card.button,
                tone: tone(card.tone),
                opens: card.link != nil,
                identifier: "pauseAll.card",
                action: card.link.map { link in { open(link) } }
            )
        }
        if let note = answer.note { DealNote(text: note) }
    }

    /// Where it can be ended by hand.
    private func open(_ link: String) {
        guard !isBusy, let url = URL(string: link) else { return }
        onClose()
        Task {
            // The sheet goes first.
            try? await Task.sleep(for: .milliseconds(400))
            DeepLinkRouter.shared.handle(url: url)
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
            why: NetworkMonitor.shared.isOnline ? nil : "You\u{2019}re offline. Nothing is paused yet.",
            isInline: true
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
