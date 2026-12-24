//
//  MovedOutNotice.swift
//  Pantopus
//
//  "This person moved out" on a Home's Members screen. A resident tells
//  Pantopus that a past tenant left; the person is asked, keeps their
//  access meanwhile, and only Pantopus decides. Same words as the web's
//  `components/home/members/MovedOutNotice.tsx` and Members page.
//

import SwiftUI

/// Someone who lives here told Pantopus this person moved out: they can say they still live here, or leave the Home.
struct MovedOutNotice: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let answered: Bool
    let isBusy: Bool
    let onStillHere: () -> Void
    let onMovedOut: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Do you still live here?")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.warning)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("membersMovedOut_heading")
            Text(
                "Someone who lives here told Pantopus you moved out. You keep your access while Pantopus looks into it."
                    + (answered ? " You said you still live here." : "")
            )
            .scaledFont(12)
            .foregroundStyle(Theme.Color.appTextStrong)
            .accessibilityIdentifier("membersMovedOut_body")
            if isBusy {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityIdentifier("membersMovedOut_busy")
            } else {
                dynamicTypeSize.claimActionLayout {
                    if !answered {
                        HomeClaimActionButton(
                            title: "I still live here",
                            icon: .check,
                            tone: .accept,
                            identifier: "membersMovedOut_stillHere",
                            action: onStillHere
                        )
                    }
                    HomeClaimActionButton(
                        title: "I moved out",
                        icon: .doorOpen,
                        tone: .neutral,
                        identifier: "membersMovedOut_movedOut",
                        action: onMovedOut
                    )
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.warningLight, lineWidth: 1)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("membersMovedOut")
    }
}

/// "Moved out?" asks first and says what happens; the confirmation shows as a toast.
struct MovedOutDialogs: ViewModifier {
    @Bindable var viewModel: MembersListViewModel
    @Binding var target: MemberActionTarget?

    func body(content: Content) -> some View {
        content
            .alert(
                target.map { MembersListViewModel.movedOutPrompt(name: $0.name).title } ?? "",
                isPresented: Binding(get: { target != nil }, set: { if !$0 { target = nil } }),
                presenting: target
            ) { member in
                Button("Tell Pantopus") {
                    target = nil
                    Task { await viewModel.reportMovedOut(userId: member.userId) }
                }
                .accessibilityIdentifier("membersList_movedOutConfirm")
                Button("Cancel", role: .cancel) { target = nil }
            } message: { member in
                Text(MembersListViewModel.movedOutPrompt(name: member.name).message)
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    // Above the invite button.
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s16 + Spacing.s5)
                        .dismissToast(after: toast) { viewModel.toast = nil }
                }
            }
    }
}

#Preview {
    VStack {
        MovedOutNotice(answered: false, isBusy: false, onStillHere: {}, onMovedOut: {})
        MovedOutNotice(answered: true, isBusy: false, onStillHere: {}, onMovedOut: {})
    }
}
