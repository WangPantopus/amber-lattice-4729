//
//  RebookRailView.swift
//  Pantopus
//
//  "Rebook a favorite helper" rail — a horizontal card row of the
//  poster's recently-completed tasks with the worker who did them and a
//  one-tap Rebook CTA that opens the composer prefilled with the task
//  title. Mirrors RN `components/gigs/RebookSection.tsx`, mounted above
//  the My tasks list.
//
//  Backend: `GET /api/gigs/rebookable` (`backend/routes/gigs.js:2885`).
//  The rail renders nothing until loaded and nothing when the server
//  returns an empty list — it is an opportunistic accessory, not a
//  primary surface, so it carries no empty/error state of its own
//  (matching RN's silent-catch behaviour).
//
//  On an iPad and the open iPhone Duo the helpers are rows under each other
//  (`RebookRows`): in a list with a task beside it a strip would show two
//  cards and hide the rest.
//

import Foundation
import Observation
import SwiftUI

// MARK: - View model

@Observable
@MainActor
public final class RebookRailViewModel {
    public enum State: Sendable, Equatable {
        case loading
        case loaded([RebookableGigDTO])
        /// Fetch failed — the rail hides itself rather than shouting.
        case unavailable
    }

    private var storedState: State = .loading
    public private(set) var state: State {
        get { canDisplay ? storedState : .unavailable }
        set { storedState = newValue }
    }

    private let api: APIClient
    private let openingIdentity: GigStopViewModel.Identity?
    private var loadedOnce = false
    private var screenActive = true
    private var screenGeneration = 0
    private var loadGeneration = 0

    init(api: APIClient = .shared) {
        self.api = api
        openingIdentity = GigStopViewModel.currentIdentity(api: api)
    }

    public var isCurrentAccount: Bool {
        openingIdentity != nil && GigStopViewModel.currentIdentity(api: api) == openingIdentity
    }

    private var canDisplay: Bool {
        screenActive && isCurrentAccount
    }

    private func isCurrent(_ generation: Int) -> Bool {
        generation == screenGeneration && canDisplay && !Task.isCancelled
    }

    public var isVisible: Bool {
        !items.isEmpty
    }

    public var items: [RebookableGigDTO] {
        if case let .loaded(items) = state { return items }
        return []
    }

    public func retire() {
        screenActive = false
        screenGeneration += 1
        loadGeneration += 1
        loadedOnce = false
        storedState = .unavailable
    }

    public func load() async {
        guard isCurrentAccount, !Task.isCancelled else { return }
        screenActive = true
        guard !loadedOnce else { return }
        loadedOnce = true
        await refresh()
    }

    public func refresh() async {
        guard canDisplay, !Task.isCancelled else { return }
        loadGeneration += 1
        let generation = loadGeneration
        let screen = screenGeneration
        do {
            let response: RebookableGigsResponse = try await api.request(GigExtrasEndpoints.rebookable())
            guard generation == loadGeneration, isCurrent(screen) else { return }
            loadedOnce = true
            state = .loaded(response.rebookable)
        } catch {
            guard generation == loadGeneration, isCurrent(screen) else { return }
            loadedOnce = false
            state = .unavailable
        }
    }

    func rebookAction(_ gig: RebookableGigDTO, onRebook: @escaping @MainActor (RebookableGigDTO) -> Void) -> @MainActor () -> Void {
        let generation = screenGeneration
        return { [weak self] in
            guard let self, isCurrent(generation), items.contains(gig) else { return }
            onRebook(gig)
        }
    }

    // MARK: - Pure projections (test surface)

    /// "Mar 4" — the completion date under the category/price line.
    public static func completedLabel(_ iso: String?) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else {
            return nil
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }

    /// `$60` for whole dollars, `$62.50` otherwise — RN `formatPrice`.
    public static func priceLabel(_ price: Double?) -> String? {
        guard let price else { return nil }
        if price == price.rounded() { return "$\(Int(price))" }
        return String(format: "$%.2f", price)
    }

    /// "Cleaning · $60" — category and price, either half optional.
    public static func taskLabel(category: String?, price: Double?) -> String {
        let parts = [
            GigsCategory.from(backendKey: category).label,
            priceLabel(price)
        ].compactMap { $0 }
        return parts.joined(separator: " · ")
    }

    /// "4.9" — one decimal, or an em dash when the worker has no rating.
    public static func ratingLabel(_ rating: Double?) -> String {
        guard let rating, rating > 0 else { return "\u{2014}" }
        return String(format: "%.1f", rating)
    }
}

// MARK: - View

/// Horizontal rail of rebookable tasks. Collapses to nothing while
/// loading, on failure, and when the list is empty.
public struct RebookRailView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var viewModel: RebookRailViewModel
    /// A big screen's rows: all of them, not the first few.
    @State private var showsAll = false
    private let onRebook: @MainActor (RebookableGigDTO) -> Void

    /// Not `public`: the default argument constructs a `RebookRailViewModel`,
    /// whose init is internal because it takes an internal `APIClient`.
    init(
        viewModel: RebookRailViewModel = RebookRailViewModel(),
        onRebook: @escaping @MainActor (RebookableGigDTO) -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onRebook = onRebook
    }

    public var body: some View {
        // A stack, not a Group: the rail is empty until it has loaded, and a Group with no content never appears, so
        // the .task below (the load) never ran. The empty stack takes no space.
        VStack(spacing: Spacing.s0) {
            // Launch cut #4 (Open gigs): "Rebook" opens the open-task composer,
            // the rail's only action, so the rail is hidden for the first launch.
            if scenePhase == .active, LaunchFeatures.openGigs, viewModel.isVisible {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                        header
                        if WideLayout.isBigScreen {
                            RebookShowAll(count: viewModel.items.count, showsAll: $showsAll)
                        }
                    }
                    if WideLayout.isBigScreen {
                        RebookRows(viewModel: viewModel, showsAll: showsAll, onRebook: onRebook)
                    } else {
                        strip
                    }
                }
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s2)
                .accessibilityIdentifier("rebookRail")
            }
        }
        .task(id: scenePhase) {
            guard scenePhase == .active, LaunchFeatures.openGigs else { return }
            await viewModel.load()
        }
        .onChange(of: scenePhase) { _, phase in
            // A block or profile change on another device can hide a past helper.
            if phase != .active { viewModel.retire() }
        }
        .onDisappear { viewModel.retire() }
        .onChange(of: viewModel.isCurrentAccount) { _, current in
            if !current { viewModel.retire() }
        }
    }

    private var strip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(viewModel.items) { gig in
                    card(gig)
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Rebook a favorite helper")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text("One tap to rehire")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("rebookRailHeader")
    }

    private func card(_ gig: RebookableGigDTO) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            workerRow(gig)
            HStack(spacing: 3) {
                Icon(.star, size: 12, strokeWidth: 2.2, color: Theme.Color.warning)
                Text(RebookRailViewModel.ratingLabel(gig.worker?.rating))
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Text(RebookRailViewModel.taskLabel(category: gig.category, price: gig.price))
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
            if let completed = RebookRailViewModel.completedLabel(gig.completedAt) {
                Text(completed)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            RebookButton(gig: gig, fillsWidth: true, action: viewModel.rebookAction(gig, onRebook: onRebook))
        }
        .padding(Spacing.s3)
        .frame(width: 152, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("rebookRail.\(gig.id)")
    }

    private func workerRow(_ gig: RebookableGigDTO) -> some View {
        HStack(spacing: Spacing.s2) {
            RebookHelperAvatar(worker: gig.worker)
            Text(gig.worker?.displayName ?? "Helper")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
        }
    }
}
