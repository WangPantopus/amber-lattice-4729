//
//  ProfileStrengthCard.swift
//  Pantopus
//
//  A10.7 — the owner's profile-strength card: a percentage + caption over a
//  completion bar and a "finish these" checklist (done steps strike through;
//  the pending step surfaces an inline "Add" that opens Edit Business Page).
//
//  This is the strength-meter idiom (a progress bar over a per-item list)
//  applied to page completeness; the shared `StrengthMeter` primitive is
//  password-specific (four rule segments), so the owner page-strength reads
//  as its own card while keeping the same visual grammar.
//
//  It folds to one line ("Profile strength · 6 of 8"): by itself once every
//  step is done, else by a tap, remembered for the business on this device
//  (Navigation & UX Simplification, founder 2026-12-20, spec 3.2 tab 1).
//
//  Design reference: `docs/designs/A10/business-owner-frames.jsx`
//  (ProfileStrength).
//

import SwiftUI

@MainActor
struct ProfileStrengthCard: View {
    let strength: OwnerProfileStrength
    /// The member may edit the page: the steps' "Add" is theirs.
    let canEdit: Bool
    /// Opens Edit Business Page focused on the pending step.
    let onAddStep: @MainActor (OwnerStrengthStep) -> Void
    /// What the person last chose for this business, on this device.
    @AppStorage private var fold: Fold

    /// The person's own choice: none yet, folded, or opened (and whether every step was done then: finishing the last
    /// one folds a card left open).
    private enum Fold: Int {
        case unset, folded, opened, openedComplete
    }

    init(
        strength: OwnerProfileStrength,
        businessId: String,
        canEdit: Bool = true,
        onAddStep: @escaping @MainActor (OwnerStrengthStep) -> Void
    ) {
        self.strength = strength
        self.canEdit = canEdit
        self.onAddStep = onAddStep
        _fold = AppStorage(wrappedValue: .unset, "businessHome.setupFold.\(businessId)")
    }

    private var fraction: Double {
        Double(strength.percent) / 100
    }

    private var doneCount: Int {
        strength.steps.filter(\.done).count
    }

    private var isComplete: Bool {
        !strength.steps.isEmpty && doneCount == strength.steps.count
    }

    private var isFolded: Bool {
        guard !strength.steps.isEmpty else { return false }
        return switch fold {
        case .folded: true
        case .openedComplete: false
        case .unset, .opened: isComplete
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if strength.steps.isEmpty {
                header
            } else {
                Button(action: toggle) {
                    Group {
                        if isFolded { foldedLine } else { header }
                    }
                    .contentShape(Rectangle())
                    .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityValue(isFolded ? "Collapsed" : "Expanded")
                .accessibilityIdentifier("businessOwner.profileStrength.fold")
            }
            if !isFolded {
                bar
                    .padding(.top, 9)
                    .padding(.bottom, 11)
                checklist
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, isFolded ? Spacing.s0 : 13)
        .padding(.bottom, isFolded ? Spacing.s0 : 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOwner.profileStrength")
    }

    private func toggle() {
        let next: Fold = if isFolded { isComplete ? .openedComplete : .opened } else { .folded }
        withAnimation(.easeOut(duration: 0.18)) { fold = next }
    }

    /// The card on one line.
    private var foldedLine: some View {
        HStack(spacing: Spacing.s2) {
            Text("Profile strength \u{00B7} \(doneCount) of \(strength.steps.count)")
                .scaledFont(13.5, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if isComplete {
                Icon(.checkCircle, size: 16, strokeWidth: 2.4, color: Theme.Color.success)
                    .accessibilityHidden(true)
            }
            Spacer(minLength: Spacing.s2)
            foldChevron(.chevronDown)
        }
        .frame(minHeight: 46)
    }

    private func foldChevron(_ icon: PantopusIcon) -> some View {
        Icon(icon, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
            .accessibilityHidden(true)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Profile strength")
                    .font(.system(size: 13, weight: .bold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appText)
                Text(strength.caption)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Text("\(strength.percent)%")
                .font(.system(size: 18, weight: .heavy).monospacedDigit())
                .tracking(-0.4)
                .foregroundStyle(Theme.Color.success)
                .accessibilityLabel("\(strength.percent) percent complete")
            if !strength.steps.isEmpty { foldChevron(.chevronUp) }
        }
    }

    private var bar: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(Theme.Color.appSurfaceSunken)
                Capsule(style: .continuous)
                    .fill(Theme.Color.successSolid)
                    .frame(width: max(0, proxy.size.width * fraction))
            }
        }
        .frame(height: 7)
        .accessibilityHidden(true)
    }

    private var checklist: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(strength.steps) { step in
                stepRow(step)
            }
        }
    }

    private func stepRow(_ step: OwnerStrengthStep) -> some View {
        HStack(spacing: 9) {
            checkmark(done: step.done)
            Text(step.label)
                .font(.system(size: 12.5, weight: step.done ? .medium : .semibold))
                .strikethrough(step.done, color: Theme.Color.appTextSecondary)
                .foregroundStyle(step.done ? Theme.Color.appTextSecondary : Theme.Color.appText)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let cta = step.ctaLabel, !step.done {
                Button { onAddStep(step) } label: {
                    Text(cta)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.business)
                        .padding(.horizontal, 11)
                        .padding(.vertical, Spacing.s1)
                        .background(
                            Theme.Color.businessBg,
                            in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        )
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(!canEdit)
                .accessibilityLabel("\(cta) \(step.label)")
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(step.label), \(step.done ? "done" : "to do")")
    }

    private func checkmark(done: Bool) -> some View {
        ZStack {
            if done {
                Circle().fill(Theme.Color.successBg)
                Icon(.check, size: 11, strokeWidth: 3, color: Theme.Color.success)
            } else {
                Circle()
                    .strokeBorder(
                        Theme.Color.appBorder,
                        style: StrokeStyle(lineWidth: 1.5, dash: [3, 2])
                    )
            }
        }
        .frame(width: 18, height: 18)
    }
}

#Preview("ProfileStrengthCard") {
    ProfileStrengthCard(
        strength: OwnerProfileStrength(
            percent: 92,
            caption: "One step from a complete page",
            steps: [
                OwnerStrengthStep(id: "basics", label: "Logo, banner & description", done: true),
                OwnerStrengthStep(id: "hours", label: "Hours & service area", done: true),
                OwnerStrengthStep(id: "photos", label: "Add 2 more work photos", done: false, ctaLabel: "Add")
            ]
        ),
        businessId: "preview"
    ) { _ in }
        .padding(Spacing.s4)
        .background(Theme.Color.appBg)
}
