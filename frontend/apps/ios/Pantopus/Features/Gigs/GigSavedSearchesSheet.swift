//
//  GigSavedSearchesSheet.swift
//  Pantopus
//
//  "Saved searches" manage sheet (P6a), presented from the Gig filter
//  sheet footer. Lists the caller's saved searches with a per-row
//  notify toggle + delete, both optimistic with revert-on-failure.
//  Four states: shimmer rows / designed empty / loaded / error+retry.
//

import SwiftUI

/// Saved-searches manage sheet. Host presents via `.sheet`.
public struct GigSavedSearchesSheet: View {
    @State private var viewModel: GigSavedSearchesViewModel
    @Environment(\.dismiss) private var dismiss

    init(viewModel: GigSavedSearchesViewModel = GigSavedSearchesViewModel()) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            content
        }
        .background(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .dismissesOnEscape()
        .task { await viewModel.load() }
        .overlay(alignment: .bottom) { GigSavedSearchesToast(viewModel: viewModel, bottom: Spacing.s8) }
        .accessibilityIdentifier("savedSearchesSheet")
    }

    private var header: some View {
        HStack {
            Text("Saved searches")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button {
                dismiss()
            } label: {
                Icon(.x, size: 20, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("savedSearchesCloseButton")
        }
        .padding(.leading, Spacing.s4)
        .padding(.trailing, Spacing.s2)
        .frame(height: 56)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    // MARK: - States

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading: loadingFrame
        case .empty: emptyFrame
        case let .loaded(rows): listFrame(rows)
        case let .error(message): errorFrame(message)
        }
    }

    /// Shimmer rows mirroring the loaded row geometry.
    private var loadingFrame: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(0..<3, id: \.self) { _ in GigSavedSearchShimmer() }
            Spacer()
        }
        .padding(Spacing.s4)
        .accessibilityIdentifier("savedSearches.loading")
    }

    private var emptyFrame: some View {
        EmptyState(
            icon: .bell,
            headline: "No saved searches yet",
            subcopy: "Save a search from the filters and we'll alert you when a new task matches."
        )
        .accessibilityIdentifier("savedSearches.empty")
    }

    private func listFrame(_ rows: [GigSavedSearchRowContent]) -> some View {
        ScrollView {
            LazyVStack(spacing: Spacing.s2) {
                ForEach(rows) { row in
                    GigSavedSearchRow(row: row, viewModel: viewModel)
                }
            }
            .padding(Spacing.s4)
        }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("savedSearches.list")
    }

    private func errorFrame(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load saved searches")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                Task { await viewModel.refresh() }
            } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("savedSearches.retry")
            Spacer()
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("savedSearches.error")
    }
}

#Preview {
    GigSavedSearchesSheet()
}
