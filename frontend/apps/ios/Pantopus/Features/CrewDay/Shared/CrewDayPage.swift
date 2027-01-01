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
        if case .forbidden = error as? APIError { return .kept(CrewDayErrors.message(error)) }
        if CrewDayErrors.deniesAccess(error) { return .gone }
        switch showing {
        case .loaded, .gone, .kept: return showing
        case .loading, .failed: return .failed(CrewDayErrors.message(error))
        }
    }

    var value: Value? {
        if case let .loaded(value) = self { return value }
        return nil
    }
}

/// A private page is opened by one session. Only a read started after a refusal can open it again.
@Observable
@MainActor
final class CrewDayPrivatePage<Value: Decodable & Sendable & Equatable> {
    let session = AuthManager.shared.requestSessionGeneration
    private(set) var turn = 0
    private(set) var phase = CrewDayPhase<Value>.loading

    var current: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }

    func holds(_ number: Int) -> Bool {
        number == turn && current && !Task.isCancelled
    }

    func close(_ error: (any Error)? = nil) {
        turn += 1
        phase = error.map { .after($0, showing: .loading) } ?? .gone
    }

    /// A delayed denial also invalidates a different refresh already in flight.
    @discardableResult
    func load(_ read: @MainActor () async throws -> Value) async -> Value? {
        guard current else {
            close()
            return nil
        }
        turn += 1
        let number = turn
        do {
            let value = try await read()
            guard holds(number) else { return nil }
            phase = .loaded(value)
            return value
        } catch is CancellationError {
            return nil
        } catch {
            if CrewDayErrors.deniesAccess(error) {
                close(error)
            } else if holds(number) {
                phase = .after(error, showing: phase)
            }
            return nil
        }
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

/// The buttons a page or a sheet keeps at its foot, over what scrolls.
struct CrewDayDock<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: Spacing.s2, content: content)
            .padBottomActionWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
    }
}

/// The box being typed in, in a sheet. With the keyboard up only a little room is left above the pinned bar, and a box
/// that fills with words would run on behind it: the sheet scrolls as far as it takes to show all of the box.
@Observable @MainActor
final class CrewDaySheetTyping {
    private(set) var box = ""
    private(set) var turn = 0

    func show(_ box: String) {
        (self.box, turn) = (box, turn + 1)
    }
}

/// A short sheet of a page: its title, a line under it, its words and its buttons. What `dock` holds stays at the foot; at
/// the accessibility text sizes, where it would take half the screen, it ends the page instead.
struct CrewDaySheet<Content: View, Dock: View>: View {
    let title: String
    var line: String?
    var closes = "Cancel"
    /// Typed words or picked photos that a tap beside the sheet would lose.
    var holdsWork = false
    var isBusy = false
    var detents: Set<PresentationDetent> = [.medium, .large]
    /// False while the dock has nothing in it: an empty bar would cover the page's last rows.
    var hasDock = true
    let onClose: @MainActor () -> Void
    @ViewBuilder let content: () -> Content
    @ViewBuilder let dock: () -> Dock
    @State private var height: CGFloat = 320
    @State private var dockHeight: CGFloat = 0
    @State private var typing = CrewDaySheetTyping()
    @Environment(\.dynamicTypeSize) private var typeSize

    private var pinsDock: Bool {
        Dock.self != EmptyView.self && hasDock && !typeSize.isAccessibilitySize
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        if let line { CrewDayWords(text: line, isQuiet: true) }
                        content()
                        if !pinsDock { dock() }
                    }
                    .padding(Spacing.s4)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                }
                .safeAreaInset(edge: .bottom, spacing: Spacing.s0) {
                    if pinsDock {
                        CrewDayDock(content: dock)
                            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { dockHeight = $0 }
                    }
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: typing.turn) { proxy.scrollTo(typing.box) }
                .background(Theme.Color.appBg)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(closes, action: onClose).disabled(isBusy)
                    }
                }
            }
        }
        .environment(typing)
        .crewDayShowsPartsAtTop()
        .quoteCardHeight(height + (pinsDock ? dockHeight : 0))
        .presentationDetentsFittingContentOnIPad(detents, dragIndicator: .visible)
        .closesOnEscape(closes, enabled: !holdsWork && !isBusy, perform: onClose)
        .keepsTypedWords(holdsWork, isBusy: isBusy)
        .sheetLeavesScreenColumn()
    }
}

extension CrewDaySheet where Dock == EmptyView {
    init(
        title: String,
        line: String? = nil,
        closes: String = "Cancel",
        holdsWork: Bool = false,
        isBusy: Bool = false,
        detents: Set<PresentationDetent> = [.medium, .large],
        onClose: @escaping @MainActor () -> Void,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.init(
            title: title,
            line: line,
            closes: closes,
            holdsWork: holdsWork,
            isBusy: isBusy,
            detents: detents,
            onClose: onClose,
            content: content
        ) { EmptyView() }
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
