//
//  SavedRecordCard.swift
//  Pantopus
//
//  Saved on the Record tab of your own profile (the founder, December 24, 2026): how many of each kind you saved, and
//  the way to each. The app draws it for its owner alone; it is never sent with the profile, so no one else's view of
//  the page, and no preview of one, can have it.
//

import SwiftUI

struct SavedRecordCard: View {
    /// Opens Saved, on a category or on everything (nil).
    let onOpen: @MainActor (String?) -> Void
    @State private var page: SavedPageDTO?
    @State private var failed = false

    var body: some View {
        ProfileBlockCard(padded: false) {
            HStack(alignment: .firstTextBaseline) {
                Text("Saved")
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                HStack(spacing: Spacing.s1) {
                    Icon(.lock, size: 12, color: Theme.Color.appTextSecondary)
                    Text("Only you see this")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .accessibilityElement(children: .combine)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s1)
            content
        }
        .task { await read() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("recordSaved")
    }

    @ViewBuilder private var content: some View {
        if let page {
            if page.categories.isEmpty {
                note("Posts, plans, tasks, items and businesses you save show up here.")
            }
            ForEach(page.categories) { category in
                ProfileTileRow(
                    tile: ProfileTile(icon: SavedLook.icon(category.key), tint: SavedLook.tint(category.key)),
                    title: category.label,
                    detail: category.count == 1 ? "1 saved" : "\(category.count) saved"
                ) { onOpen(category.key) }
                    .accessibilityIdentifier("recordSaved.\(category.key)")
                ProfileRowDivider()
            }
            allRow(page.total > 0 ? "See all \(page.total), newest first" : "Open Saved") { onOpen(nil) }
                .accessibilityIdentifier("recordSaved.all")
        } else if failed {
            note("Couldn't load what you saved.")
            allRow("Try again") { Task { await read() } }
        } else {
            VStack(spacing: Spacing.s3) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(width: nil, height: 36, cornerRadius: Radii.md) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading what you saved")
        }
    }

    private func note(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s2)
    }

    private func allRow(_ title: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.horizontal, Spacing.s4)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover()
    }

    private func read() async {
        failed = false
        do {
            page = try await APIClient.shared.request(SavedEndpoints.list(limit: 1))
        } catch {
            if page == nil, !Task.isCancelled { failed = true }
        }
    }
}

/// A tab's blocks; on the owner's own Record, Saved too, after the chart and before the record's lines.
struct ProfileTabBlocks: View {
    let blocks: [ProfilePageBlockDTO]
    let context: ProfileBlockContext
    let monthBeside: ProfilePageModel?
    /// Opens Saved, on the owner's own Record; nil anywhere else.
    let onOpenSaved: (@MainActor (String?) -> Void)?

    private static func isChart(_ block: ProfilePageBlockDTO) -> Bool {
        if case .recordChart = block.content { true } else { false }
    }

    var body: some View {
        if let onOpenSaved {
            let chart = blocks.filter(Self.isChart)
            if !chart.isEmpty {
                ProfileBlockList(blocks: chart, context: context, monthBeside: monthBeside)
                    .padding(.horizontal, Spacing.s4)
            }
            SavedRecordCard(onOpen: onOpenSaved)
                .padding(.horizontal, Spacing.s4)
            ProfileBlockList(blocks: blocks.filter { !Self.isChart($0) }, context: context, monthBeside: nil)
                .padding(.horizontal, Spacing.s4)
        } else {
            ProfileBlockList(blocks: blocks, context: context, monthBeside: monthBeside)
                .padding(.horizontal, Spacing.s4)
        }
    }
}
