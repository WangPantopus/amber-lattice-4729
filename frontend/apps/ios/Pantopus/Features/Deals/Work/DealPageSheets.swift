//
//  DealPageSheets.swift
//  Pantopus
//
//  What a deal's page opens over itself: changing the search or the instructions, and "Review and start again"
//  (`docs/product/deal-agent/02-pilot-contract.md`, section 11): a deal only starts again from its terms as they are now.
//

import SwiftUI

/// The sheets of a deal's page: changing the search or the instructions, and reading them once more before a start.
struct DealPageSheets: ViewModifier {
    @Binding var changing: FindWorkModel?
    @Binding var instructing: LetPantopusModel?
    @Binding var reviewing: DealReviewModel?
    let onDone: () -> Void
    let onChange: () -> Void

    func body(content: Content) -> some View {
        content
            .sheet(item: $changing) { model in
                FindWorkView(model: model, isSheet: true, onBack: { changing = nil }, onFound: { _ in
                    changing = nil
                    onDone()
                })
                .keepsTypedWords(model.isTouched, isBusy: model.isSaving)
                .presentationSizingPageOnIPad()
                .sheetLeavesScreenColumn()
            }
            .sheet(item: $instructing) { model in
                LetPantopusSheet(
                    model: model,
                    onUse: { _ in
                        instructing = nil
                        onDone()
                    },
                    onManual: { instructing = nil },
                    onClose: { instructing = nil }
                )
            }
            .sheet(item: $reviewing) { model in
                DealReviewSheet(
                    model: model,
                    onStarted: {
                        reviewing = nil
                        onDone()
                    },
                    onChange: {
                        reviewing = nil
                        // One sheet closes before the next opens.
                        Task {
                            try? await Task.sleep(for: .milliseconds(450))
                            onChange()
                        }
                    },
                    onClose: { reviewing = nil }
                )
            }
    }
}

/// "Review and start again": the current terms, what is allowed and what never happens, then the one button that starts it.
struct DealReviewSheet: View {
    let model: DealReviewModel
    let onStarted: () -> Void
    let onChange: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: title, isBusy: model.isStarting, onClose: onClose)
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton()
                    case let .unread(words): DealUnread(words: words) { await model.read() }
                    case .ready: terms
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            if model.stage == .ready { buttons }
        }
        .background(Theme.Color.appBg)
        .task { await model.read() }
        .keepsTypedWords(false, isBusy: model.isStarting)
        .closesOnEscape(enabled: !model.isStarting, perform: onClose)
        .cardIdealHeight(800)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dealReview")
    }

    private var title: String {
        guard model.onlyLooks else { return "Review and start again" }
        return model.page?.isHelpers == true ? "Your search" : "Your instructions"
    }

    private var buttons: some View {
        DealBottomBar(primary: model.onlyLooks ? nil : start, quiet: model.page?.isEditable == true ? change : close)
    }

    private var start: DealAct {
        DealAct(
            title: "Start again",
            isEnabled: model.canStart && NetworkMonitor.shared.isOnline,
            isBusy: model.isStarting,
            identifier: "dealReview.start"
        ) { Task { if await model.start() { onStarted() } } }
    }

    private var change: DealAct {
        DealAct(
            title: model.page?.isHelpers == true ? "Change search" : "Change instructions",
            identifier: "dealReview.change",
            run: onChange
        )
    }

    private var close: DealAct {
        DealAct(title: "Close", identifier: "dealReview.close", run: onClose)
    }

    private var terms: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: model.title)
            DealNote(
                text: model.page?.isHelpers == true
                    ? "I\u{2019}ll find matches. You choose which bids to send." : "You\u{2019}ll pick and pay."
            )
            .accessibilityIdentifier("dealReview.level")
            if let words = model.refusal ?? model.problem {
                DealCard(title: words, tone: .warning, identifier: "dealReview.problem")
            }
            DealRowGroup(rows: model.summary, identifier: "dealReview.summary")
            if !model.allowed.isEmpty {
                DealOverline(text: "Pantopus may")
                list(model.allowed, icon: .check, tint: Theme.Color.success)
            }
            if !model.never.isEmpty {
                DealOverline(text: "Pantopus never")
                list(model.never, icon: .x, tint: Theme.Color.appTextSecondary)
            }
            if let words = model.othersSee { DealNote(text: words) }
            if let words = model.endsLine { DealNote(text: words) }
            if model.page?.isEditable == false { DealNote(text: DealWords.elsewhere).accessibilityIdentifier("dealReview.elsewhere") }
        }
    }

    private func list(_ lines: [String], icon: PantopusIcon, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(lines, id: \.self) { line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    Icon(icon, size: 15, strokeWidth: 2.6, color: tint)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                        .accessibilityHidden(true)
                    Text(line)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .dealBox()
    }
}
