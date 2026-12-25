//
//  UniversalSearchComponents.swift
//  Pantopus
//
//  S2 — the pieces the universal-search results list is built from:
//  the overline section header, the hairline-row card, the partial-
//  failure notice, and the "browse nearby businesses" CTA. Split out of
//  `UniversalSearchView` so neither file outgrows the SwiftLint
//  type-body budget.
//
//  Geometry follows the A08 "Discover hub" frame: 14/11pt overline
//  header with a trailing count, then a 16pt-radius surface card whose
//  rows are separated by hairlines inset past the 40pt leading glyph.
//

import SwiftUI

/// Overline section header — glyph + plural label + row count. Only the
/// "All" tab renders these.
struct UniversalSearchSectionHeader: View {
    let section: UniversalSearchSection

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(section.kind.icon, size: 14, color: section.kind.accent)
            Text(section.kind.sectionTitle, style: .overline)
                .foregroundStyle(Theme.Color.appTextStrong)
            Spacer(minLength: Spacing.s0)
            Text("\(section.results.count)")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .padding(.top, Spacing.s4)
        .padding(.bottom, Spacing.s2)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("universalSearchSection_\(section.kind.rawValue)")
    }
}

/// One section's rows inside a bordered surface card.
@MainActor
struct UniversalSearchResultsCard: View {
    let section: UniversalSearchSection
    /// The page's only group: on a big screen that holds two columns its rows run across both, in turn.
    var isOnlyGroup = false
    let onOpen: @MainActor (UniversalSearchDestination) -> Void

    var body: some View {
        Group {
            if isOnlyGroup, section.results.count > 1, WideLayout.mayBeBigScreen {
                WideColumns {
                    ForEach(Array(section.results.enumerated()), id: \.element.id) { index, result in
                        UniversalSearchColumnRow(index: index) { row(result) }
                            .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                    }
                }
            } else {
                VStack(spacing: Spacing.s0) {
                    ForEach(Array(section.results.enumerated()), id: \.element.id) { index, result in
                        if index > 0 { UniversalSearchHairline() }
                        row(result)
                    }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .padding(.bottom, Spacing.s1)
    }

    private func row(_ result: UniversalSearchResult) -> some View {
        Button { onOpen(result.destination) } label: {
            UniversalSearchRow(result: result)
        }
        .buttonStyle(.plain)
        .universalSearchKeyPlace(UniversalSearchKeyLines.id(result))
        .accessibilityIdentifier("universalSearchRow_\(result.kind.rawValue)_\(result.id)")
    }
}

/// The line between two rows, inset past the picture.
private struct UniversalSearchHairline: View {
    var body: some View {
        Divider()
            .background(Theme.Color.appBorderSubtle)
            .padding(.leading, Spacing.s12 + Spacing.s3)
    }
}

/// A row in `WideColumns`: the line above it, but for the first row of each column.
private struct UniversalSearchColumnRow<Row: View>: View {
    let index: Int
    @ViewBuilder let row: () -> Row
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if index >= (split ? 2 : 1) { UniversalSearchHairline() }
            row()
                // The rows across from each other stay level, with and without a second line.
                .frame(minHeight: split ? 64 : nil)
        }
    }
}

/// One universal-search row: avatar (or tinted kind glyph), title +
/// subtitle, accent meta, chevron.
struct UniversalSearchRow: View {
    let result: UniversalSearchResult

    var body: some View {
        HStack(spacing: Spacing.s3) {
            leading
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(result.title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                if let subtitle = result.subtitle {
                    Text(subtitle)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: Spacing.s0)
            if let meta = result.meta {
                Text(meta)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(result.kind.accent)
                    .lineLimit(1)
            }
            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .contentShape(Rectangle())
        .pointerRowHover()
    }

    @ViewBuilder private var leading: some View {
        if let url = result.imageURL {
            CachedAsyncImage(url: url) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFill()
                } else {
                    glyph
                }
            }
            .frame(width: 40, height: 40)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        } else {
            glyph
        }
    }

    private var glyph: some View {
        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            .fill(result.kind.accentBackground)
            .frame(width: 40, height: 40)
            .overlay(Icon(result.kind.icon, size: 18, color: result.kind.accent))
    }
}

/// Inline "this one source failed" strip. Shown only on the "All" tab,
/// where the other four still have rows to render — a partial outage
/// must not blank what did load.
struct UniversalSearchNotice: View {
    let kind: UniversalSearchKind
    let onRetry: @MainActor () async -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 14, color: Theme.Color.warning)
            Text(kind.failureNotice)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextStrong)
            Spacer(minLength: Spacing.s0)
            Button {
                Task { await onRetry() }
            } label: {
                Text("Retry")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .pointerHighlight(cornerRadius: Radii.sm)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier("universalSearchNotice_\(kind.rawValue)")
    }
}

/// Under the results: a grey row while some sources haven't answered yet, or the "Tasks" tab's next page.
struct UniversalSearchMore: View {
    let viewModel: UniversalSearchViewModel

    var body: some View {
        if viewModel.awaitsMore {
            SearchResultShimmerRow()
                .padding(.horizontal, -Spacing.s4)
                .padding(.top, Spacing.s3)
                .accessibilityLabel("Still searching")
        } else if viewModel.activeTab == .tasks, !viewModel.awaitsAnswer, viewModel.moreTasks?.words == viewModel.trimmedQuery {
            Button { Task { await viewModel.loadMoreTasks() } } label: {
                Text("Show more")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("universalSearchMoreTasks")
        }
    }
}

/// "Browse nearby businesses" card — RN renders this above the results
/// whenever the Businesses tab is active (`src/app/discover.tsx:412`).
struct UniversalSearchBrowseNearbyCard: View {
    let onTap: @MainActor () -> Void

    var body: some View {
        Button { onTap() } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.building2, size: 18, color: Theme.Color.primaryInk)
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    Text("Browse nearby businesses")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Text("Find trusted businesses near you, recommended by people near you")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.primaryInk)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .background(Theme.Color.primary50)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.primary200, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("universalSearchBrowseNearbyBusinesses")
        .besideFold()
    }
}
