//
//  TakenCareThingView.swift
//  Pantopus
//
//  The page about one thing on "Taken care of" (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 7): a plain
//  sentence, what happens next, only the buttons it has, and what happened lately. And "Earlier": everything done before
//  today. Both stand beside the list on a big screen.
//

import SwiftUI

struct TakenCareThingView: View {
    let viewModel: TakenCareOfViewModel
    let id: String
    let onBack: @MainActor () -> Void
    @Environment(\.isOpenedBesideList) private var isBeside

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollView {
                if let row {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        bar.scrolling
                        sentence(row.detail.sentence)
                        if row.detail.next != nil || row.detail.note != nil { next(row.detail) }
                        if !row.buttons.isEmpty { TakenCareButtons(viewModel: viewModel, controls: row.buttons) }
                        if let lately = row.lately, !lately.isEmpty { self.lately(lately) }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, Spacing.s10)
                }
            }
        }
        .background(Theme.Color.appBg)
        // Over the list, the questions are asked here; beside it the list asks them.
        .modifier(AsksOverList(viewModel: viewModel, asks: !isBeside))
        .onChange(of: row == nil) { _, isGone in
            // Deleted, here or on another device. A list that is covered isn't drawn, so this page notices it.
            guard isGone, !isBeside else { return }
            onBack()
            viewModel.closedGone(id)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("takenCare.thing")
    }

    private var row: AITakenCareRowDTO? {
        viewModel.row(id)
    }

    private var bar: TakenCareTopBar {
        TakenCareTopBar(title: row?.title ?? "", onBack: onBack, titleScrolls: true)
    }

    private func sentence(_ words: String) -> some View {
        PlaceGroupSurface(horizontalPadding: 18) {
            Text(words)
                .scaledFont(20)
                .lineSpacing(5)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 18)
        }
        .accessibilityIdentifier("takenCare.sentence")
    }

    private func next(_ detail: AITakenCareRowDTO.Detail) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if let next = detail.next {
                    Text(next)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                if let note = detail.note {
                    Text(note)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 14)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("takenCare.next")
    }

    private func lately(_ times: [AITakenCareRowDTO.Time]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text(TakenCareSentences.lately)
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 2)
                .padding(.bottom, 10)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(times.enumerated()), id: \.offset) { index, time in
                    if index > 0 { PlaceRowDivider() }
                    TakenCareTimeRow(title: time.day, line: time.line, link: time.link)
                }
            }
        }
        .padding(.top, Spacing.s1)
    }
}

/// The questions over the list's own, on the page that covers it.
private struct AsksOverList: ViewModifier {
    let viewModel: TakenCareOfViewModel
    let asks: Bool

    func body(content: Content) -> some View {
        if asks {
            @Bindable var viewModel = viewModel
            content
                .modifier(TakenCareQuestions(viewModel: viewModel))
                .tellsGroup($viewModel.telling) { Task { await viewModel.load() } }
        } else {
            content
        }
    }
}

/// A thing's buttons, in the server's order: two side by side where they fit. Of three, the first and the last share a line
/// and the longer one between them has its own under them; on a wide page all three share one.
struct TakenCareButtons: View {
    let viewModel: TakenCareOfViewModel
    let controls: [AITakenCareRowDTO.Control]
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(PagesOver.self) private var pages: PagesOver?

    var body: some View {
        if controls.count == 2, !typeSize.isAccessibilitySize {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { buttons(controls) }
                VStack(spacing: 10) { buttons(controls) }
            }
        } else if controls.count == 3, !typeSize.isAccessibilitySize {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { buttons(controls) }
                    .frame(minWidth: 720)
                VStack(spacing: 10) {
                    HStack(spacing: 10) { buttons([controls[0], controls[2]]) }
                    buttons([controls[1]])
                }
            }
        } else {
            VStack(spacing: 10) { buttons(controls) }
        }
    }

    private func buttons(_ controls: [AITakenCareRowDTO.Control]) -> some View {
        ForEach(controls) { control in
            let busy = viewModel.isBusy(control)
            TakenCareWideButton(
                title: busy ? TakenCareSentences.saving : control.label,
                style: control.style == "filled" ? .filled : control.style == "destructive" ? .destructive : .plain,
                isEnabled: control.known == .open || control.known == .tellGroup
                    || (viewModel.busy == nil && NetworkMonitor.shared.isOnline),
                identifier: "takenCare.control.\(control.kind)"
            ) {
                if control.known == .open, let link = control.link {
                    PagesOver.open(link, over: pages, tabs: tabs)
                } else {
                    viewModel.tap(control)
                }
            }
        }
    }
}

/// A button as wide as its place: outlined, filled for "yes, do it", red words for what can't be undone.
struct TakenCareWideButton: View {
    enum Style {
        case plain, filled, destructive
    }

    let title: String
    var style = Style.plain
    var isEnabled = true
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(ink)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s3)
                .frame(maxWidth: .infinity, minHeight: 50)
                .background(style == .filled ? Theme.Color.primarySolid : Theme.Color.appSurface, in: shape)
                .overlay(shape.strokeBorder(style == .filled ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 1))
                .contentShape(shape)
                .pointerLift(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .opacity(isEnabled ? 1 : 0.45)
        .accessibilityIdentifier(identifier)
    }

    private var ink: Color {
        switch style {
        case .plain: Theme.Color.appText
        case .filled: Theme.Color.appTextInverse
        case .destructive: Theme.Color.error
        }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// A day and what came of it; it opens what it is about, when there is something to open.
struct TakenCareTimeRow: View {
    let title: String
    let line: String
    let link: String?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(PagesOver.self) private var pages: PagesOver?

    var body: some View {
        let opens = link.map { DeepLinkRouter.shared.canResolve(path: $0) } ?? false
        let words = HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if opens {
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 48)
        if opens, let link {
            Button {
                PagesOver.open(link, over: pages, tabs: tabs)
            } label: {
                words
                    .contentShape(Rectangle())
                    .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
        } else {
            words.accessibilityElement(children: .combine)
        }
    }
}

/// Something done: its picture, its name and what came of it.
struct TakenCareReceiptRow: View {
    let receipt: AITakenCareReceiptDTO
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(PagesOver.self) private var pages: PagesOver?

    var body: some View {
        let opens = receipt.link.map { DeepLinkRouter.shared.canResolve(path: $0) } ?? false
        TakenCareRow(
            look: .of(receipt.kind),
            title: receipt.title,
            line: receipt.line,
            opens: opens,
            identifier: "takenCare.receipt"
        ) {
            guard let link = receipt.link else { return }
            PagesOver.open(link, over: pages, tabs: tabs)
        }
    }
}

/// Everything done before today, under its days.
struct TakenCareEarlierView: View {
    let viewModel: TakenCareOfViewModel
    let onBack: @MainActor () -> Void

    private struct Day: Identifiable {
        let title: String
        var receipts: [AITakenCareReceiptDTO]

        var id: String {
            receipts.first?.id ?? title
        }
    }

    private var days: [Day] {
        viewModel.earlier.reduce(into: []) { days, receipt in
            if days.last?.title == receipt.day {
                days[days.count - 1].receipts.append(receipt)
            } else {
                days.append(Day(title: receipt.day, receipts: [receipt]))
            }
        }
    }

    private var bar: TakenCareTopBar {
        TakenCareTopBar(title: TakenCareSentences.earlier, onBack: onBack, titleScrolls: true)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Spacing.s0) {
                    bar.scrolling
                    ForEach(days) { day in
                        TakenCareHeading(title: day.title)
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                            ForEach(day.receipts) { receipt in
                                if receipt.id != day.receipts.first?.id { TakenCareDivider() }
                                TakenCareReceiptRow(receipt: receipt)
                            }
                        }
                    }
                    end
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .refreshable { await viewModel.loadEarlier(fromStart: true) }
        }
        .background(Theme.Color.appBg)
        .task { await viewModel.loadEarlier(fromStart: true) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("takenCare.earlierPage")
    }

    @ViewBuilder private var end: some View {
        switch viewModel.earlierState {
        case .reading where viewModel.earlier.isEmpty, .unread:
            TakenCareEarlierSkeleton()
        // One view for both: it asks for the next stretch, and must not go away while that is being read.
        case .more, .reading:
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 60)
                .task(id: viewModel.earlierStretches) { await viewModel.loadEarlier() }
        case .failed:
            VStack(spacing: Spacing.s3) {
                Text(TakenCareSentences.unreadTitle)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(TakenCareSentences.unreadLine)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                TakenCareWideButton(title: TakenCareSentences.tryAgain, identifier: "takenCare.earlier.tryAgain") {
                    Task { await viewModel.loadEarlier(fromStart: viewModel.earlier.isEmpty) }
                }
                .frame(maxWidth: 260)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .padding(.top, Spacing.s6)
        case .all:
            EmptyView()
        }
    }
}

private struct TakenCareEarlierSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Shimmer(width: 160, height: 17, cornerRadius: Radii.sm)
            Shimmer(height: 200, cornerRadius: Radii.xl)
        }
        .padding(.top, Spacing.s5)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading what was done")
    }
}
