//
//  GigSearchRecents.swift
//  Pantopus
//
//  The task search on a big screen before a word is typed: what was searched for lately, in one line over the newest
//  tasks. iPhones and the closed Duo keep nothing and show nothing here.
//

import SwiftUI

/// The searches made lately, newest first; the line scrolls. A tap searches again. One of them goes by a long press or a
/// right click, all of them by Clear.
struct GigSearchRecents: View {
    let searches: [String]
    let onSearch: @MainActor (String) -> Void
    let onRemove: @MainActor (String) -> Void
    let onClear: @MainActor () -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(searches, id: \.self) { words in
                    chip(words)
                }
                Button(action: onClear) {
                    Text("Clear")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear recent searches")
                .accessibilityIdentifier("gigSearch.clearRecents")
            }
            .padding(.horizontal, Spacing.s4)
        }
        .padding(.bottom, Spacing.s1)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Recent searches")
        .accessibilityIdentifier("gigSearch.recents")
    }

    private func chip(_ words: String) -> some View {
        Button { onSearch(words) } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.history, size: 14, color: Theme.Color.appTextSecondary)
                Text(words)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 32)
            .background(Theme.Color.appSurfaceSunken, in: Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Remove", role: .destructive) { onRemove(words) }
        }
        .accessibilityLabel("Search for \(words)")
        .accessibilityIdentifier("gigSearch.recent_\(words)")
    }
}
