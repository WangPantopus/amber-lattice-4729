//
//  FormBottomCTA.swift
//  Pantopus
//
//  The button pinned under a form (`FormShell(bottomActionLabel:)`), and the width every bottom action row keeps on a
//  big screen (`padBottomActionWidth()`).
//

import SwiftUI

/// Sticky primary CTA pinned below the scrollable form body. Used by
/// `FormShell(bottomActionLabel:…)` for create-style flows (auth signup,
/// later: long create wizards) where a top-right action would scroll out
/// of view in long forms.
struct FormBottomCTA: View {
    let label: String
    let icon: PantopusIcon?
    let isEnabled: Bool
    let isSaving: Bool
    /// Room kept clear on the trailing side, under a form's preview.
    var trailingRoom: CGFloat = 0
    let onCommit: () -> Void

    var body: some View {
        Button(action: onCommit) {
            Group {
                if isSaving {
                    ProgressView()
                        .tint(Theme.Color.appTextInverse)
                } else {
                    HStack(spacing: Spacing.s2) {
                        if let icon {
                            Icon(icon, size: 16, color: Theme.Color.appTextInverse)
                        }
                        Text(label)
                            .pantopusTextStyle(.body)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appTextInverse)
                    }
                }
            }
            .frame(maxWidth: .infinity, minHeight: 48)
        }
        .background(isEnabled ? Theme.Color.primarySolid : Theme.Color.appBorderStrong)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        // Around the button rather than in its label: the fill is drawn here.
        .pointerLift(cornerRadius: Radii.lg)
        // On an iPad the button keeps a button's width, centered, however wide the screen.
        .padBottomActionWidth()
        // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .padding(.trailing, trailingRoom)
        // On an iPad the bar's line runs the window's width, as its band does.
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).topBarSpansWindow()
        }
        .disabled(!isEnabled)
        .accessibilityLabel(label)
        .accessibilityIdentifier("formBottomCommitButton")
    }
}

extension View {
    /// A bottom action row (Continue, Save, Send) on a big screen (an iPad, the open iPhone Duo): no wider than 560 pt
    /// and centered, so it stays a button rather than a banner across a wide window, with the screen around it as
    /// before. Phones and the closed Duo keep the full-width row.
    /// One layout either way, so folding the Duo keeps the buttons (and a running action's state) as they are.
    /// Half folded like a book, with the fold down through the row, it takes the larger side beside the crease.
    @MainActor
    func padBottomActionWidth() -> some View {
        PadBottomActionLayout(caps: WideLayout.isBigScreen) { self }
            .besideFoldKeepingSize()
    }
}

/// Caps its one subview at a button row's width, centered in the width offered; uncapped, it lays the subview out
/// exactly as without it. Being a layout, it hides a `.layoutPriority` set on the wrapped view from the parent: put a
/// priority after `padBottomActionWidth()`, not before (no caller sets one today).
private struct PadBottomActionLayout: Layout {
    let caps: Bool
    static let maximumWidth: CGFloat = 560

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        guard let subview = subviews.first else { return .zero }
        guard caps else { return subview.sizeThatFits(proposal) }
        let size = subview.sizeThatFits(capped(proposal))
        return CGSize(width: proposal.width ?? size.width, height: size.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard let subview = subviews.first else { return }
        guard caps else {
            subview.place(at: bounds.origin, anchor: .topLeading, proposal: proposal)
            return
        }
        subview.place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center, proposal: capped(proposal))
    }

    private func capped(_ proposal: ProposedViewSize) -> ProposedViewSize {
        ProposedViewSize(width: proposal.width.map { min($0, Self.maximumWidth) }, height: proposal.height)
    }
}
