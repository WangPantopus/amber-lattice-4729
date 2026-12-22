//
//  GigSavedSearchesSection.swift
//  Pantopus
//
//  A person's saved searches in the task filters themselves, on a big
//  screen: what they already watch is seen beside the filters, with each
//  one's alerts and Delete there. A phone, and the closed iPhone Duo, open
//  them from the filters' footer (`GigSavedSearchesSheet`).
//

import SwiftUI

/// The last part of the task filters on a big screen. Not a filter: Reset and Apply leave it alone.
struct GigSavedSearchesSection: View {
    /// The sheet's own model, which "All … saved searches" opens too, so both show the same.
    let viewModel: GigSavedSearchesViewModel
    let onShowAll: @MainActor () -> Void
    @ScaledMetric(relativeTo: .caption2) private var titleSize = PantopusTextStyle.overline.size

    /// The most shown here; the rest are a tap away.
    private static let shown = 4

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // As the filters' own titles (`FilterSectionRow`).
            Text(
                "Saved searches",
                style: .overline,
                font: .system(size: titleSize, weight: PantopusTextStyle.overline.weight)
            )
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task { await viewModel.load() }
        .overlay(alignment: .bottom) { GigSavedSearchesToast(viewModel: viewModel, bottom: Spacing.s2) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gigFilters.savedSearches")
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s2) {
                ForEach(0..<2, id: \.self) { _ in GigSavedSearchShimmer() }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading your saved searches")
        case .empty:
            Text("None yet. Pick what you look for, then \u{201C}Save this search\u{201D}: we'll alert you when a new task matches.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("gigFilters.savedSearches.empty")
        case let .loaded(rows):
            VStack(spacing: Spacing.s2) {
                ForEach(rows.prefix(Self.shown)) { row in
                    GigSavedSearchRow(row: row, viewModel: viewModel)
                }
                if rows.count > Self.shown {
                    showAll(rows.count)
                }
            }
        case .error:
            RefreshNotice(text: "Couldn't load your saved searches.") {
                Task { await viewModel.refresh() }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
    }

    private func showAll(_ count: Int) -> some View {
        Button(action: onShowAll) {
            Text("All \(count) saved searches")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("gigFilters.manageSearches")
    }
}

/// One saved search: its name, what it looks for, its alerts and Delete. The same in the sheet and in the filters.
struct GigSavedSearchRow: View {
    let row: GigSavedSearchRowContent
    let viewModel: GigSavedSearchesViewModel

    /// Delete takes a tap in 44 points on a big screen. Beside the switch on a phone it keeps the 36 it had.
    private var deleteReach: CGFloat {
        WideLayout.isBigScreen ? 4 : 0
    }

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 3) {
                Text(row.name)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text(row.summary)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                if let created = row.createdLabel {
                    Text(created)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            Spacer(minLength: Spacing.s2)
            Toggle(
                "",
                isOn: Binding(
                    get: { row.notify },
                    set: { value in Task { await viewModel.setNotify(id: row.id, to: value) } }
                )
            )
            .labelsHidden()
            .tint(Theme.Color.primary600)
            .accessibilityLabel(row.notify ? "Alerts on" : "Alerts off")
            .accessibilityIdentifier("savedSearches.row_\(row.id).notify")
            Button {
                Task { await viewModel.deleteSearch(id: row.id) }
            } label: {
                Icon(.trash2, size: 16, strokeWidth: 2, color: Theme.Color.error)
                    .frame(width: 36, height: 36)
                    .pointerHighlight(cornerRadius: Radii.md)
                    .hitArea(horizontal: deleteReach, vertical: deleteReach)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Delete saved search")
            .accessibilityIdentifier("savedSearches.row_\(row.id).delete")
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        // Its own group, so the row's name isn't written over its switch's and Delete's.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("savedSearches.row_\(row.id)")
    }
}

/// A saved search on its way, as its row is laid out.
struct GigSavedSearchShimmer: View {
    var body: some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 6) {
                Shimmer(width: 170, height: 12, cornerRadius: Radii.xs)
                Shimmer(width: 220, height: 9, cornerRadius: Radii.xs)
                Shimmer(width: 90, height: 8, cornerRadius: Radii.xs)
            }
            Spacer()
            Shimmer(width: 46, height: 26, cornerRadius: Radii.pill)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}

/// What went wrong with an alert switched or a search deleted, over the list it belongs to.
struct GigSavedSearchesToast: View {
    let viewModel: GigSavedSearchesViewModel
    let bottom: CGFloat

    var body: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast)
                .padding(.bottom, bottom)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: 2.5) {
                    viewModel.toast = nil
                }
                .accessibilityIdentifier("savedSearches.toast")
        }
    }
}
