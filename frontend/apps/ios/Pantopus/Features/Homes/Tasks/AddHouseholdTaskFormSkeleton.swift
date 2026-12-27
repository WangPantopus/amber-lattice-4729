//
//  AddHouseholdTaskFormSkeleton.swift
//  Pantopus
//

import SwiftUI

/// Shimmer skeleton shown while Edit-mode hydration runs. Mirrors the
/// loaded geometry so the form snaps in without a layout jump.
@MainActor
struct AddHouseholdTaskFormSkeleton: View {
    /// A task is added, not edited. A big screen's page says so from the start, and has the form's own X.
    let isNew: Bool
    /// Something is typed: the form is read again after a look at another app, and its X still asks.
    let isDirty: Bool
    let onClose: @MainActor () -> Void

    var body: some View {
        Group {
            // Nothing here is typed or scrolled, so a fold may draw it anew.
            if WideLayout.isBigScreen { form } else { page }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("addHouseholdTaskFormSkeleton")
    }

    /// The form's own frame: the groups stand where its fields will, beside them the task's row (a new one's among the
    /// open tasks).
    private var form: some View {
        FormShell(
            title: isNew ? "Add task" : "Edit task",
            rightActionLabel: "Save",
            isValid: false,
            isDirty: isDirty,
            onClose: onClose,
            onCommit: {},
            content: {
                HomeFormLoadingGroup()
                HomeFormLoadingGroup(fields: 1)
                HomeFormLoadingGroup()
                HomeFormLoadingGroup(fields: 1)
            }
        )
        .livePreview {
            HomeFormPreview(title: "How it shows in Tasks", identifier: "addHouseholdTaskPreviewLoading") {
                VStack(spacing: Spacing.s2) {
                    ForEach(0..<(isNew ? 3 : 1), id: \.self) { _ in
                        Shimmer(height: 76, cornerRadius: Radii.lg)
                    }
                }
            }
        }
    }

    private var page: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            ZStack {
                Text("Edit task")
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 44)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            }
            ForEach(0..<3, id: \.self) { group in
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Shimmer(width: 96, height: 12)
                        .padding(.horizontal, Spacing.s4)
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        ForEach(0..<(group == 0 ? 2 : 2), id: \.self) { _ in
                            Shimmer(width: 240, height: 44)
                        }
                    }
                    .padding(Spacing.s4)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .padding(.horizontal, Spacing.s4)
                }
            }
            Spacer()
        }
    }
}

#Preview("Add - empty") {
    AddHouseholdTaskFormView(homeId: "preview-home") {}
}

#Preview("Edit - prefilled") {
    AddHouseholdTaskFormView(
        homeId: "preview-home",
        taskId: "preview-task"
    ) {}
}
