//
//  CrewDayPage.swift
//  Pantopus
//
//  The frame of Crew Day's pages: a bar, then sections in one column on a phone and two on a big screen, with the four
//  states of anything that is read.
//

import SwiftUI

/// What a page reads.
enum CrewDayPhase<Value: Sendable & Equatable>: Equatable {
    case loading
    case loaded(Value)
    /// It isn't there, or isn't this person's to see.
    case gone
    /// It is there, and only for others: the server says who, and trying again changes nothing.
    case kept(String)
    case failed(String)

    /// What a failed read leaves on the page: what was read before stays, unless it is gone.
    static func after(_ error: any Error, showing: CrewDayPhase) -> CrewDayPhase {
        if CrewDayErrors.isGone(error) { return .gone }
        if case .forbidden = error as? APIError { return .kept(CrewDayErrors.message(error)) }
        return showing.value == nil ? .failed(CrewDayErrors.message(error)) : showing
    }

    var value: Value? {
        if case let .loaded(value) = self { return value }
        return nil
    }
}

extension View {
    /// A section of a page, with the page's gap under it, so whatever starts a column stands level with the other's.
    func crewDaySection(_ column: PlaceColumn, _ order: Int) -> some View {
        padding(.bottom, Spacing.s4)
            .placeColumn(column, order: order)
    }
}

/// A page's sections, scrolled and pulled to refresh.
struct CrewDayColumns<Content: View>: View {
    var onRefresh: (@MainActor @Sendable () async -> Void)?
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            WideColumns(content: content)
                .wideColumnsMargins()
                .padding(.top, Spacing.s4)
                .padding(.bottom, Spacing.s6)
        }
        .scrollDismissesKeyboard(.interactively)
        .modifier(PullsToRefresh(onRefresh: onRefresh))
        .wideColumnsScreen()
    }
}

private struct PullsToRefresh: ViewModifier {
    let onRefresh: (@MainActor @Sendable () async -> Void)?

    func body(content: Content) -> some View {
        if let onRefresh { content.refreshable { await onRefresh() } } else { content }
    }
}

/// Before there is something to show, and when there won't be.
struct CrewDayPhaseNote<Value: Sendable & Equatable>: View {
    let phase: CrewDayPhase<Value>
    let gone: String
    let retry: @MainActor () async -> Void

    var body: some View {
        switch phase {
        case .loading, .loaded:
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Shimmer(height: 28, cornerRadius: Radii.md).frame(maxWidth: 240)
                Shimmer(height: 110, cornerRadius: Radii.xl)
                Shimmer(height: 180, cornerRadius: Radii.lg)
                Shimmer(height: 120, cornerRadius: Radii.lg)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .accessibilityElement()
            .accessibilityLabel("Loading")
        case .gone:
            EmptyState(icon: .calendarX, headline: gone, subcopy: "It may have closed, or it isn't yours to see.")
                .centeredClearOfFold()
                .accessibilityIdentifier("crewDay.gone")
        case let .kept(message):
            EmptyState(icon: .lock, headline: "Not open to you", subcopy: message)
                .centeredClearOfFold()
                .accessibilityIdentifier("crewDay.kept")
        case let .failed(message):
            EmptyState(
                icon: .cloudOff,
                headline: "Couldn't load this",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await retry() }
            )
            .centeredClearOfFold()
            .accessibilityIdentifier("crewDay.failed")
        }
    }
}

/// A short sheet of a page: its title, a line under it, its words and its buttons.
struct CrewDaySheet<Content: View>: View {
    let title: String
    var line: String?
    var closes = "Cancel"
    /// Typed words or picked photos that a tap beside the sheet would lose.
    var holdsWork = false
    var isBusy = false
    var detents: Set<PresentationDetent> = [.medium, .large]
    let onClose: @MainActor () -> Void
    @ViewBuilder let content: () -> Content
    @State private var height: CGFloat = 320

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let line { CrewDayWords(text: line, isQuiet: true) }
                    content()
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(closes, action: onClose).disabled(isBusy)
                }
            }
        }
        .crewDayShowsPartsAtTop()
        .quoteCardHeight(height)
        .presentationDetentsFittingContentOnIPad(detents, dragIndicator: .visible)
        .closesOnEscape(closes, enabled: !holdsWork && !isBusy, perform: onClose)
        .keepsTypedWords(holdsWork, isBusy: isBusy)
        .sheetLeavesScreenColumn()
    }
}

/// Reads again while the page is open and the app in front, sooner than a person would ask.
struct CrewDayReadsAgain: ViewModifier {
    let every: Duration
    let read: @MainActor () async -> Void
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await read()
                try? await Task.sleep(for: every)
            }
        }
    }
}

extension View {
    func readsAgain(every: Duration = .seconds(20), _ read: @escaping @MainActor () async -> Void) -> some View {
        modifier(CrewDayReadsAgain(every: every, read: read))
    }
}
