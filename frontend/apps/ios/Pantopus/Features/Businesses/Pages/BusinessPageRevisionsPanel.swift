//
//  BusinessPageRevisionsPanel.swift
//  Pantopus
//
//  A custom page's published versions, under its row in the list of pages
//  (`BusinessPagesView`): who published each and when, and Restore.
//

import SwiftUI

@MainActor
struct BusinessPageRevisionsPanel: View {
    let viewModel: BusinessPagesViewModel
    let onRestore: @MainActor (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let message = viewModel.revisionsErrorMessage {
                Text(message)
                    .font(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    Task { await viewModel.retryRevisions() }
                } label: {
                    Text("Retry")
                        .font(.caption)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Retry revision history")
                .accessibilityIdentifier("businessPages.retryRevisions")
            }
            if viewModel.isLoadingRevisions {
                Shimmer(height: 40, cornerRadius: Radii.sm)
                Shimmer(height: 40, cornerRadius: Radii.sm)
            } else if viewModel.revisions.isEmpty {
                if viewModel.revisionsErrorMessage == nil {
                    Text("No revision history")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .frame(maxWidth: .infinity, alignment: .center)
                }
            } else {
                ForEach(viewModel.revisions) { revision in
                    HStack(spacing: Spacing.s2) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(revision.title)
                                .pantopusTextStyle(.small)
                                .foregroundStyle(Theme.Color.appTextStrong)
                            Text(revision.subtitle)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer()
                        Button {
                            onRestore(revision.revision)
                        } label: {
                            HStack(spacing: Spacing.s1) {
                                Icon(.undo2, size: 14, color: Theme.Color.appTextInverse)
                                Text("Restore")
                                    .pantopusTextStyle(.caption)
                                    .foregroundStyle(Theme.Color.appTextInverse)
                            }
                            .padding(.horizontal, Spacing.s3)
                            .padding(.vertical, Spacing.s1)
                            .background(Theme.Color.primarySolid)
                            .clipShape(Capsule())
                            .pointerLift(cornerRadius: Radii.pill)
                            .hitArea(vertical: 11)
                        }
                        .buttonStyle(.plain)
                        .disabled(viewModel.restoringRevision != nil)
                        .accessibilityIdentifier("businessPages.restore.\(revision.revision)")
                    }
                }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken)
        .accessibilityIdentifier("businessPages.revisions")
    }
}
