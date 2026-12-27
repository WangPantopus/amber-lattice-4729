//
//  SearchListRecents.swift
//  Pantopus
//
//  What `SearchListShell` shows before anything is typed: the recent searches,
//  or nothing where the screen keeps none.
//

import SwiftUI

struct SearchListRecents: View {
    let queries: [String]
    let onTap: (String) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                if !queries.isEmpty {
                    Text("Recent", style: .overline)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s4)
                        .padding(.bottom, Spacing.s2)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(Array(queries.enumerated()), id: \.offset) { _, entry in
                        Button { onTap(entry) } label: {
                            HStack(spacing: Spacing.s3) {
                                Icon(.history, size: 18, color: Theme.Color.appTextSecondary)
                                Text(entry)
                                    .pantopusTextStyle(.body)
                                    .foregroundStyle(Theme.Color.appText)
                                Spacer(minLength: Spacing.s0)
                            }
                            .padding(.horizontal, Spacing.s4)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerRowHover()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Search for \(entry)")
                        .accessibilityIdentifier("searchListRecent.\(entry)")
                        Divider()
                            .background(Theme.Color.appBorderSubtle)
                            .padding(.leading, Spacing.s4 + 18 + Spacing.s3)
                    }
                }
            }
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("searchListRecentSection")
    }
}
