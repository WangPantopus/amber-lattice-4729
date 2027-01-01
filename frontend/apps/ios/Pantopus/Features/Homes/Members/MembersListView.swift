//
//  MembersListView.swift
//  Pantopus
//
//  T6.3a / P9 — Thin wrapper around `ListOfRowsView` for the per-home
//  Members screen. The data source carries rows + chrome; the view
//  dispatches the model's `pendingEvent` to the Invite wizard sheet, a
//  per-row action sheet (Change role / Remove), and the Requests tab's
//  Invite / Decline confirms.
//

import SwiftUI

/// Current Home occupants plus the sender invitation queue. Invitation actions
/// use protected reviewed sender commands; membership actions remain separate.
public struct MembersListView: View {
    @State private var viewModel: MembersListViewModel
    @Environment(\.openBeside) private var openBeside
    @State private var invitationTarget: HomeInvitationSenderTarget?
    @State private var invitationResult: String?
    @State private var showingResidencyReview = false
    @State private var removalPresentation: HomeMemberRemovalPresentation?
    @State private var savedAttempts = SavedHouseholdAttempts()
    @State private var removalResult: String?
    @State private var actionsTarget: MemberActionTarget?
    @State private var roleTarget: MemberActionTarget?
    @State private var movedOutTarget: MemberActionTarget?
    @State private var approveTarget: RequestTarget?
    @State private var declineTarget: RequestTarget?

    private let homeId: String
    /// Opens the invite once the list says this person may invite (the guidance reminder "Invite your household").
    @State private var opensInvite: Bool
    private let onAddGuest: () -> Void
    /// A member's or requester's row: their profile.
    private let onOpenProfile: (String) -> Void
    /// "I moved out" and "Remove from home" on their own row: the Leave home screen, which also knows where to go afterwards.
    private let onLeaveHome: () -> Void

    /// `initialTab` opens a notification's section (Requests); the model
    /// falls back to Members when the viewer can't review requests.
    public init(
        homeId: String,
        initialTab: String = MembersTab.members,
        opensInvite: Bool = false,
        onOpenProfile: @escaping (String) -> Void = { _ in },
        onAddGuest: @escaping () -> Void = {},
        onLeaveHome: @escaping () -> Void
    ) {
        self.homeId = homeId
        _opensInvite = State(initialValue: opensInvite)
        self.onOpenProfile = onOpenProfile
        self.onAddGuest = onAddGuest
        self.onLeaveHome = onLeaveHome
        let model = MembersListViewModel(homeId: homeId)
        model.selectedTab = initialTab
        _viewModel = State(initialValue: model)
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            if let invitationResult {
                Text(invitationResult)
                    .pantopusTextStyle(.caption)
                    .padding(Spacing.s3)
                    .accessibilityIdentifier("membersListInvitationResult")
            }
            if !viewModel.memberListRefused, savedAttempts.invitation {
                Button("Check an unfinished invitation") { invitationTarget = .init(action: .create, invitationId: nil) }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("membersListInvitationRecovery")
            }
            if savedAttempts.removal {
                Button("Check an unfinished removal") { removalPresentation = .init(target: nil) }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("membersListRemovalRecovery")
            }
            if let removalResult {
                Text(removalResult)
                    .pantopusTextStyle(.caption)
                    .padding(Spacing.s3)
                    .accessibilityIdentifier("membersListRemovalResult")
            }
            if let report = viewModel.movedOutAboutYou {
                MovedOutNotice(
                    answered: report.answered,
                    isBusy: viewModel.isAnsweringMovedOut,
                    onStillHere: { Task { await viewModel.answerStillHere() } },
                    onMovedOut: onLeaveHome
                )
                .readableWidth()
            }
            ListOfRowsView(dataSource: viewModel)
                .opensBeside(openBeside, placeholder: "Pick someone to see their profile here.", icon: .users) { row in
                    guard let userId = viewModel.profile(ofRow: row.id) else { return [] }
                    return [HubRoute.publicProfile(userId: userId), YouRoute.publicProfile(userId: userId)]
                }
                .rowDialogs { row in AnyView(Color.clear.modifier(memberActions(ofRow: row.id))) }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("membersList")
        .onAppear { Analytics.track(.screenMembersListViewed) }
        .onChange(of: viewModel.isCurrent) { _, current in if !current { viewModel.retire() } }
        .task {
            savedAttempts = .current()
            await viewModel.load()
        }
        .onChange(of: viewModel.pendingEvent) { _, event in
            handle(event)
        }
        .onChange(of: viewModel.canManageMembers, initial: true) { _, canInvite in
            guard opensInvite, canInvite else { return }
            opensInvite = false
            invitationTarget = .init(action: .create, invitationId: nil)
        }
        .onChange(of: invitationTarget?.id) { _, id in
            if id == nil {
                savedAttempts = .current()
            } else {
                invitationResult = nil
            }
        }
        .sheet(item: $invitationTarget, onDismiss: { Task { await viewModel.refresh() } }, content: { target in
            InviteMemberWizardView(homeId: homeId, target: target) { original in
                invitationTarget = nil
                if let original {
                    removalResult = nil
                    invitationResult = switch (original.outcome?.state, original.action) {
                    case ("completed", .withdraw): "Invitation withdrawn."
                    case ("completed", .resend): "Resend requested."
                    case ("completed", _): "Invitation created. It's under Pending until they answer."
                    default: "Nothing changed. You can start a new invitation."
                    }
                }
            }
            // A card sized to what it says in the middle of an iPad window; the full sheet on phones, as before.
            .presentationDetentsFittingContentOnIPad([.large])
        })
        .homeSheet(isPresented: $showingResidencyReview, onDismiss: { Task { await viewModel.refresh() } }, page: {
            NavigationStack {
                HomeClaimReviewView(homeId: homeId, initialTab: .residency, closesOnEscape: true) { showingResidencyReview = false }
                    .readableColumn()
            }
        })
        .onChange(of: removalPresentation?.id) { _, id in
            if id != nil { viewModel.suspend() } else { savedAttempts = .current() }
        }
        .sheet(item: $removalPresentation, onDismiss: { Task { await viewModel.refresh() } }, content: { presentation in
            HomeMemberRemovalView(target: presentation.target) { original in
                removalPresentation = nil
                if let original {
                    let left = original.review.dictValue?["target"]?.dictValue?["is_self"] == .bool(true)
                    invitationResult = nil
                    removalResult = original.outcome?.state == "completed"
                        ? (left ? "You left this Home." : "Member removed.") : "Nothing changed."
                }
            }
            // A card sized to what it says in the middle of an iPad window; the full sheet on phones, as before.
            .presentationDetentsFittingContentOnIPad([.large])
        })
        .modifier(MovedOutDialogs(viewModel: viewModel, target: $movedOutTarget))
        .alert(
            viewModel.tenantOrRoommate?.title ?? "",
            isPresented: Binding(get: { viewModel.tenantOrRoommate != nil }, set: { if !$0 { viewModel.tenantOrRoommate = nil } }),
            presenting: viewModel.tenantOrRoommate
        ) { answer in
            Button(answer.confirm) { Task { await viewModel.changeRole(userId: answer.userId, to: answer.role) } }
                .accessibilityIdentifier("membersList_answerConfirm")
            Button("Cancel", role: .cancel) {}
        } message: { answer in
            Text(answer.body)
        }
        .modifier(AccessRequestDialogs(
            viewModel: viewModel,
            approveTarget: $approveTarget,
            declineTarget: $declineTarget
        ))
        .alert(
            "Something went wrong",
            isPresented: Binding(
                get: { viewModel.actionError != nil },
                set: { if !$0 { viewModel.actionError = nil } }
            )
        ) {
            Button("OK", role: .cancel) { viewModel.actionError = nil }
        } message: {
            Text(viewModel.actionError ?? "")
        }
    }

    /// A member's ··· menu, at that button on every screen.
    private func memberActions(ofRow id: String) -> MemberActionsDialogs {
        MemberActionsDialogs(
            viewModel: viewModel,
            rowID: id,
            actionsTarget: $actionsTarget,
            roleTarget: $roleTarget,
            movedOutTarget: $movedOutTarget
        )
    }

    private func handle(_ event: MembersListEvent?) {
        guard let event else { return }
        switch event {
        case .openResidencyReview:
            showingResidencyReview = true
        case .openInvite:
            invitationTarget = .init(action: .create, invitationId: nil)
        case let .openInvitationSender(target):
            invitationTarget = target
        case let .openMemberRemoval(target):
            // The person's own row: this list can't load once they've left, so they leave on the page that takes them out.
            if viewModel.isSignedInPerson(target.userId) { onLeaveHome() } else { removalPresentation = .init(target: target) }
        case .openAddGuest:
            onAddGuest()
        case let .openMemberActions(target):
            actionsTarget = target
        case let .confirmRemove(userId, _):
            removalPresentation = .init(target: .init(homeId: homeId, userId: userId))
        case let .confirmApproveRequest(requestId, name):
            approveTarget = RequestTarget(requestId: requestId, name: name, identity: nil)
        case let .confirmDeclineRequest(requestId, name, identity):
            declineTarget = RequestTarget(requestId: requestId, name: name, identity: identity)
        case let .openProfile(userId):
            onOpenProfile(userId)
        }
        viewModel.pendingEvent = nil
    }

    struct RequestTarget: Identifiable, Equatable {
        let requestId: String
        let name: String
        let identity: String?
        var id: String {
            requestId
        }
    }
}

// MARK: - Member row dialogs

/// Row kebab → action sheet → role picker / remove confirm. Split into a
/// `ViewModifier` so the screen body stays under SwiftLint's body limit.
private struct MemberActionsDialogs: ViewModifier {
    let viewModel: MembersListViewModel
    /// The row whose ··· these are.
    let rowID: String
    @Binding var actionsTarget: MemberActionTarget?
    @Binding var roleTarget: MemberActionTarget?
    @Binding var movedOutTarget: MemberActionTarget?

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                actionsTarget?.name ?? "Member",
                isPresented: DialogPlace.button(rowID).isPresented($actionsTarget),
                titleVisibility: .visible,
                presenting: actionsTarget
            ) { target in
                if !target.assignableRoles.isEmpty {
                    Button("Change role") {
                        actionsTarget = nil
                        roleTarget = target
                    }
                    .accessibilityIdentifier("membersList_changeRole")
                }
                if target.canConfirmClaim {
                    Button("Yes, they live here") {
                        actionsTarget = nil
                        Task { await viewModel.confirmClaim(userId: target.userId) }
                    }
                    .accessibilityIdentifier("membersList_confirmClaimAction")
                }
                if target.canReportMovedOut {
                    Button("Moved out?") {
                        actionsTarget = nil
                        movedOutTarget = target
                    }
                    .accessibilityIdentifier("membersList_movedOutAction")
                }
                if target.canRemove {
                    Button("Remove from home", role: .destructive) {
                        actionsTarget = nil
                        Task { await viewModel.remove(userId: target.userId) }
                    }
                    .accessibilityIdentifier("membersList_removeAction")
                }
                Button("Cancel", role: .cancel) { actionsTarget = nil }
            }
            .confirmationDialog(
                roleTarget.map { "Change role: \($0.name)" } ?? "Change role",
                isPresented: DialogPlace.button(rowID).isPresented($roleTarget),
                titleVisibility: .visible,
                presenting: roleTarget
            ) { target in
                ForEach(target.assignableRoles, id: \.self) { role in
                    Button(role.label) {
                        roleTarget = nil
                        Task { await viewModel.changeRole(userId: target.userId, to: role) }
                    }
                    .accessibilityIdentifier("membersList_role_\(role.rawValue)")
                }
                Button("Cancel", role: .cancel) { roleTarget = nil }
            } message: { target in
                Text("Current role: \(MemberRole.parse(target.currentRole).label)")
            }
    }
}

// MARK: - Requests tab dialogs

/// Invite / Decline confirms for the household-access review queue.
/// Copy mirrors RN `src/app/homes/[id]/members/index.tsx:145-195`.
private struct AccessRequestDialogs: ViewModifier {
    let viewModel: MembersListViewModel
    @Binding var approveTarget: MembersListView.RequestTarget?
    @Binding var declineTarget: MembersListView.RequestTarget?

    func body(content: Content) -> some View {
        content
            .alert(
                "Send invitation",
                isPresented: Binding(
                    get: { approveTarget != nil },
                    set: { if !$0 { approveTarget = nil } }
                ),
                presenting: approveTarget
            ) { target in
                Button("Approve") {
                    Task { await viewModel.approveAccessRequest(requestId: target.requestId) }
                    approveTarget = nil
                }
                .accessibilityIdentifier("membersList_approveRequestConfirm")
                Button("Cancel", role: .cancel) { approveTarget = nil }
            } message: { _ in
                Text("This will create a personal invitation for them to accept in the app.")
            }
            .alert(
                "Decline request",
                isPresented: Binding(
                    get: { declineTarget != nil },
                    set: { if !$0 { declineTarget = nil } }
                ),
                presenting: declineTarget
            ) { target in
                Button("Decline", role: .destructive) {
                    Task { await viewModel.rejectAccessRequest(requestId: target.requestId) }
                    declineTarget = nil
                }
                .accessibilityIdentifier("membersList_declineRequestConfirm")
                Button("Cancel", role: .cancel) { declineTarget = nil }
            } message: { target in
                Text(
                    "Decline \(target.name)’s request to join as "
                        + "\(target.identity ?? "a household member")?"
                )
            }
    }
}

#Preview {
    NavigationStack {
        MembersListView(homeId: "preview-home-id") { _ in } onLeaveHome: {}
    }
}
