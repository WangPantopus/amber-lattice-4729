//
//  InsightsView.swift
//  Pantopus
//
//  "View insights" on something of your own, "Your money" from Pay & Wallet, and "Insights" from My listings and My tasks:
//  one screen that draws the page the server writes. Two columns on an iPad and the open Duo. Only its owner is answered.
//

import SwiftUI

/// Which page: the path the server knows it by ("post/<id>", "money?period=month").
struct InsightsPath: Identifiable, Hashable {
    let path: String

    var id: String {
        path
    }
}

/// What a screen does itself with a button of its insights, by the button's kind.
typealias InsightDoers = [String: @MainActor (InsightActionDTO) -> Void]

@MainActor
struct InsightsView: View {
    @State private var model: InsightsViewModel
    /// Another page opened from this one (a listing from the list).
    @State private var over: InsightsPath?
    @State private var asking: InsightActionDTO?
    @State private var typed = ""
    private let onBack: () -> Void
    /// What the screen this was opened from does itself ("edit_listing"), by the button's kind.
    private let own: InsightDoers

    init(path: String, onBack: @escaping () -> Void, own: InsightDoers = [:]) {
        _model = State(initialValue: InsightsViewModel(path: path))
        self.onBack = onBack
        self.own = own
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            OwnInsightsTopBar(title: title, onBack: onBack)
            content
        }
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.load() }
        .navigationDestination(item: $over) { next in
            InsightsView(path: next.path, onBack: { over = nil }, own: own)
                .readableColumn()
        }
        .alert(
            "How many people came?",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            presenting: asking
        ) { action in
            TextField("0 to 500", text: $typed).keyboardType(.numberPad)
            Button("Save") { send(typed, for: action) }
            Button("Cancel", role: .cancel) {}
        }
        .alert(model.message ?? "", isPresented: Binding(get: { model.message != nil }, set: { if !$0 { model.message = nil } })) {
            Button("OK", role: .cancel) {}
        }
        .modifier(InsightsMoneyCover(isMoney: model.path.hasPrefix("money")))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights")
    }

    private var title: String {
        if let page = model.page { return page.title }
        return model.path.hasPrefix("money") ? "Your money" : model.path.hasPrefix("listings") ? "My listings" : "Insights"
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading: OwnInsightsSkeleton()
        case let .loaded(page): loaded(page)
        case .gone:
            EmptyState(
                icon: .lock,
                headline: "This isn’t available",
                subcopy: "It may have been deleted, or it belongs to another account."
            )
            .centeredClearOfFold()
        case .failed: ErrorState { await model.load() }.centeredClearOfFold()
        }
    }

    private func loaded(_ page: InsightPageDTO) -> some View {
        ScrollView {
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if !model.tabs.isEmpty {
                        InsightTabs(tabs: model.tabs, isSelected: model.isSelected) { tab in Task { await model.open(tab) } }
                    }
                    if let since = model.staleSince { staleLine(since) }
                    ForEach(page.cards.filter { $0.column != "trailing" }) { card($0) }
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(page.cards.filter { $0.column == "trailing" }) { card($0) }
                    ForEach(page.footer, id: \.text) { InsightFootLine(line: $0) }
                }
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
            .opacity(model.isTurning ? 0.5 : 1)
        }
        .refreshable { await model.load() }
    }

    private func card(_ card: InsightCardDTO) -> some View {
        InsightCard(
            card: card,
            busy: model.busy,
            knows: { InsightLinks.knows($0, own: own) },
            onAction: perform,
            onAskCount: ask,
            isInWallet: false
        )
    }

    private func ask(_ action: InsightActionDTO) {
        typed = ""
        asking = action
    }

    private func staleLine(_ since: Date) -> some View {
        HStack(spacing: Spacing.s2) {
            Text("This is from \(since.formatted(date: .omitted, time: .shortened)). We couldn’t check for anything newer.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            Button("Try again") { Task { await model.load() } }
                .font(.system(size: 13, weight: .semibold))
                .frame(minHeight: 44)
        }
        .accessibilityIdentifier("insights.stale")
    }

    /// The box closes as Save is pressed: the plan it asked about comes with the press.
    private func send(_ text: String, for action: InsightActionDTO) {
        guard let count = Int(text), (0...500).contains(count) else {
            if !text.isEmpty { model.message = "Type a number from 0 to 500." }
            return
        }
        perform(InsightActionDTO(kind: "came", label: action.label, id: action.id, count: count))
    }

    private func perform(_ action: InsightActionDTO) {
        if action.kind == "insights" {
            if let path = action.path { over = InsightsPath(path: path) }
            return
        }
        Task {
            if await model.perform(action) { return }
            if let act = own[action.kind] { return act(action) }
            if let link = InsightLinks.link(for: action) { DeepLinkRouter.shared.handle(path: link) }
        }
    }
}

/// Money is covered while the app is out of sight, as Pay & Wallet is.
private struct InsightsMoneyCover: ViewModifier {
    let isMoney: Bool

    func body(content: Content) -> some View {
        if isMoney { content.sensitiveScreen() } else { content }
    }
}

/// Where a button opens when the screen under it has nothing of its own for it.
enum InsightLinks {
    private static let inPlace: Set<String> = ["insights", "came", "came_other", "came_skip", "mark_solved"]

    static func knows(_ action: InsightActionDTO, own: InsightDoers) -> Bool {
        inPlace.contains(action.kind) || own[action.kind] != nil || link(for: action) != nil
    }

    static func link(for action: InsightActionDTO) -> String? {
        switch action.kind {
        case "home_money": action.id.map { "/place/\($0)/money" }
        case "find_order": "/discover-hub"
        case "payouts": "/settings/payments"
        case "edit_post": action.id.map { "/posts/\($0)" }
        case "open_plan", "plan_again": action.id.map { "/plans/\($0)" }
        case "edit_listing": action.id.map { "/listings/\($0)" }
        case "edit_task": action.id.map { "/gigs/\($0)" }
        case "see_offers": action.id.map { action.about == "task" ? "/gigs/\($0)" : "/listings/\($0)" }
        default: nil
        }
    }
}

/// The way to a page about all of them, over My listings, My tasks and My bids.
@MainActor
struct InsightsRow: View {
    let line: String
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                Icon(.barChart3, size: 18, color: Theme.Color.primary600)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.primary50, in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Insights").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
                    Text(line)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            }
            .multilineTextAlignment(.leading)
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("insights.row")
    }
}

@MainActor
struct InsightFootLine: View {
    let line: InsightFootDTO

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            if let icon = InsightStyle.icon(line.icon) {
                Icon(icon, size: 13, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            }
            Text(line.text)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("insights.footer")
    }
}

@MainActor
private struct OwnInsightsTopBar: View {
    let title: String
    let onBack: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("insights.back")
            Spacer(minLength: Spacing.s0)
            Text(title)
                .scaledFont(16, weight: .semibold)
                .lineLimit(1)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .topBarSpansWindow()
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }
}

/// The page's own shape in gray.
@MainActor
private struct OwnInsightsSkeleton: View {
    var body: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                ForEach(0..<3, id: \.self) { index in
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        Shimmer(width: 110, height: 11)
                        Shimmer(height: 22)
                        if index > 0 { ForEach(0..<3, id: \.self) { _ in Shimmer(height: 14) } }
                    }
                    .padding(Spacing.s4)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                }
            }
            .padding(Spacing.s4)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading")
    }
}

extension View {
    /// "View insights" opens over this screen, in its own stack. `own` does what this screen has a way to do itself; the
    /// insights close first, so Back from there is this screen.
    @MainActor
    func opensInsights(_ path: Binding<InsightsPath?>, own: InsightDoers = [:]) -> some View {
        navigationDestination(item: path) { asked in
            InsightsView(
                path: asked.path,
                onBack: { path.wrappedValue = nil },
                own: own.mapValues { act in
                    { action in
                        path.wrappedValue = nil
                        act(action)
                    }
                }
            )
            .readableColumn()
        }
    }
}
