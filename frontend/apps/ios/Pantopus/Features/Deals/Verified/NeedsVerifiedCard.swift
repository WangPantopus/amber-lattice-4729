//
//  NeedsVerifiedCard.swift
//  Pantopus
//
//  In the place of a choice that needs a verified home and a verified identity (the founder's rule of December 27, 2026): why, both
//  rows with where they stand, and one button for the next step. Each step opens over the page it is on, so closing it is the way back
//  to exactly where they were, with what they had typed.
//

import SwiftUI

struct NeedsVerifiedCard: View {
    /// The choice it stands for: "Handle everything". Nil where the page has said it already.
    var title: String?
    let blocked: NeedsVerified
    let back: IdentityCheckBack?
    /// Something may be verified now: the page reads again.
    let onChange: @MainActor () async -> Void

    @State private var identity = IdentityCheckModel()
    @State private var home: HomeToVerify?
    @State private var editsName = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let title {
                Text(title)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            Text(blocked.line)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityIdentifier("needsVerified.line")
            if !blocked.needs.isEmpty {
                VStack(spacing: 0) {
                    ForEach(blocked.needs) { need in
                        PlaceRowDivider()
                        NeedsVerifiedRow(need: need)
                    }
                }
            }
            if let refusal = identity.refusal {
                Text(refusal)
                    .scaledFont(14, weight: .medium)
                    .foregroundStyle(Theme.Color.warning)
                    .accessibilityIdentifier("needsVerified.refusal")
            }
            if let next = blocked.next {
                DecisionButton(act: Decision.Act(id: "verify", title: next.label, isBusy: identity.isBusy)) { take(next) }
                    .disabled(identity.isBusy)
                    .accessibilityIdentifier("needsVerified.next")
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .dealBox()
        // Checked meanwhile: a document read, a postcard's code typed on the website, Stripe's answer.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, !identity.isBusy { Task { await onChange() } }
        }
        .verifiesHome($home) { Task { await onChange() } }
        .sheet(isPresented: $editsName, onDismiss: { Task { await onChange() } }, content: {
            EditProfileView()
                .presentationSizingPageOnIPad()
                .sheetLeavesScreenColumn()
        })
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("needsVerified")
    }

    private func take(_ step: VerifiedNeed.Step) {
        Keyboard.close()
        switch step.action {
        case .addHome: home = .add
        case .verifyHome: home = step.homeId.map(HomeToVerify.verify)
        case .verifyIdentity: Task { await identity.start(back: back, onChange: onChange) }
        case .editName: editsName = true
        }
    }
}

/// "Your home", and "Not verified yet" or a check mark.
private struct NeedsVerifiedRow: View {
    let need: VerifiedNeed

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s3) {
                    name.fixedSize()
                    Spacer(minLength: Spacing.s3)
                    mark.fixedSize()
                }
                VStack(alignment: .leading, spacing: 2) {
                    name
                    mark
                }
            }
            if let line = need.line {
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(.vertical, 13)
        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("needsVerified.\(need.kind)")
    }

    private var name: some View {
        Text(need.title)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
    }

    private var mark: some View {
        HStack(spacing: Spacing.s1) {
            if need.isDone {
                Icon(.check, size: 15, strokeWidth: 2.5, color: Theme.Color.success)
                    .accessibilityHidden(true)
            }
            Text(need.mark)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(need.isDone ? Theme.Color.success : Theme.Color.appTextSecondary)
        }
    }
}
