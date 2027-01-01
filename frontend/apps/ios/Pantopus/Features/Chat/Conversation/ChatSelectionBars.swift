//
//  ChatSelectionBars.swift
//  Pantopus
//
//  Picking several messages to delete: the count above, Delete below.
//

import SwiftUI

struct ChatSelectionTopBar: View {
    let count: Int
    let onCancel: @MainActor () -> Void

    var body: some View {
        HStack {
            Text("\(count) selected")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s0)
            Button(action: onCancel) {
                Text("Cancel")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatSelectionCancel")
        }
        .padding(.horizontal, Spacing.s4)
        .frame(height: 44)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Cancel in its top-right corner.
        .topBarSpansWindow()
        .accessibilityIdentifier("chatSelectionTopBar")
    }
}

struct ChatSelectionDeleteBar: View {
    let selectedCount: Int
    let onDelete: @MainActor () -> Void

    var body: some View {
        Button(action: onDelete) {
            HStack(spacing: Spacing.s2) {
                Icon(
                    .trash2,
                    size: 15,
                    strokeWidth: 2.4,
                    color: selectedCount == 0 ? Theme.Color.appTextMuted : Theme.Color.appTextInverse
                )
                Text("Delete")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(selectedCount == 0 ? Theme.Color.appTextMuted : Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 48)
            .background(selectedCount == 0 ? Theme.Color.appSurfaceSunken : Theme.Color.errorSolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.lg)
        .disabled(selectedCount == 0)
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s6)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityLabel("Delete \(selectedCount) selected messages")
        .accessibilityIdentifier("chatSelectionDelete")
    }
}
