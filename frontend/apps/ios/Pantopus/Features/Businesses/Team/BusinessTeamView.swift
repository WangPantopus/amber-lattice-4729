//
//  BusinessTeamView.swift
//  Pantopus
//
//  B2C — owner-side business team & roles management. A faithful clone of
//  the per-home Members screen (`Features/Homes/Members`): a roster grouped
//  into role sections + a pending-invites section, each row carrying an
//  avatar, name/email, and a role pill, with an overflow menu (Change role
//  / Manage permissions / Remove) and an invite wizard.
//
//  The shared `ListOfRowsView` archetype can't carry the granular
//  `businessTeam.*` test-tag contract (per-section / per-row / overflow
//  identifiers) without modifying shared files, so this screen renders the
//  same visual vocabulary directly while reusing `WizardShell` for the
//  invite flow and the role-palette tokens for the chips.
//
//  On a big screen a teammate opens beside the team, with their role and
//  what they may do (`BusinessTeamMemberPane`).
//
// swiftlint:disable file_length

import SwiftUI

/// Pushed onto the Business owner stack from the dashboard's "Team" row.
/// Reaches `GET /api/businesses/:id/members` (grouped by role) +
/// `GET /api/businesses/:id/seats` (pending invites) and the role / remove
/// / invite mutations.
public struct BusinessTeamView: View {
    @State private var viewModel: BusinessTeamViewModel
    @State private var activeSheet: TeamSheet?
    @State private var overflowTarget: BusinessTeamMemberRow?
    /// The teammate open beside the team on a big screen.
    @State private var openedMember: String?
    @State private var removeTarget: BusinessTeamMemberRow?
    @State private var cancelTarget: BusinessTeamPendingRow?
    /// The teammate the owner may hand the business to, and what they typed to say so.
    @State private var transferTarget: BusinessTeamMemberRow?
    @State private var transferWord = ""
    /// A short confirmation over the list (after an invite link is copied).
    @State private var toast: String?

    private let businessId: String
    /// A member's profile, from their photo and name.
    private var onOpenProfile: (@MainActor (String) -> Void)?

    public init(businessId: String, onOpenProfile: (@MainActor (String) -> Void)? = nil) {
        self.businessId = businessId
        self.onOpenProfile = onOpenProfile
        _viewModel = State(initialValue: BusinessTeamViewModel(businessId: businessId))
    }

    /// Test seam — lets previews/tests inject a pre-seeded VM.
    init(businessId: String, viewModel: BusinessTeamViewModel) {
        self.businessId = businessId
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        ZStack {
            page
        }
        .background(Theme.Color.appBg)
        .disabled(viewModel.isMutating)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("businessTeam.screen")
        .navigationTitle("Team")
        .navigationBarTitleDisplayMode(.inline)
        .task { await viewModel.load() }
        .refreshable { await viewModel.refresh() }
        .sheet(item: $activeSheet) { sheet in
            sheetBody(sheet)
        }
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(message: ToastMessage(text: toast, kind: .success))
                    .padding(.bottom, Spacing.s16)
                    .accessibilityIdentifier("businessTeam.toast")
                    .transition(.opacity)
                    .dismissToast(after: toast, minimum: 3) {
                        self.toast = nil
                    }
            }
        }
        .pantopusAnimation(.componentState, value: toast)
        .alert("Couldn't update team", isPresented: Binding(
            get: { viewModel.mutationError != nil },
            set: { if !$0 { viewModel.mutationError = nil } }
        )) {
            Button("OK") { viewModel.mutationError = nil }
        } message: {
            Text(viewModel.mutationError ?? "Please try again.")
        }
        .modifier(memberMenu(.screen))
        .alert(
            "Remove member?",
            isPresented: removeBinding,
            presenting: removeTarget
        ) { row in
            Button("Remove \(row.name)", role: .destructive) {
                Task { await viewModel.remove(userId: row.userId) }
                removeTarget = nil
            }
            .accessibilityIdentifier("businessTeam_removeConfirm")
            Button("Cancel", role: .cancel) { removeTarget = nil }
        } message: { row in
            Text("\(row.name) will lose access to this business. They can be re-invited later.")
        }
        .alert(
            transferTarget.map { "Make \($0.name) the owner?" } ?? "",
            isPresented: transferBinding,
            presenting: transferTarget
        ) { row in
            TextField("Type transfer to go ahead", text: $transferWord)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier("businessTeam.transfer.word")
            Button("Transfer", role: .destructive) { transfer(to: row) }
                .accessibilityIdentifier("businessTeam.transfer.confirm")
            Button("Cancel", role: .cancel) { transferTarget = nil }
        } message: { row in
            Text("\(row.name) will own this business: its payouts, its team and closing it. You stay as an admin, and only "
                + "they can give it back. Type \u{201C}transfer\u{201D} to go ahead.")
        }
        .alert(
            "Cancel invite?",
            isPresented: cancelBinding,
            presenting: cancelTarget
        ) { row in
            Button("Cancel invite", role: .destructive) {
                Task { await viewModel.cancelInvite(seatId: row.seatId) }
                cancelTarget = nil
            }
            .accessibilityIdentifier("businessTeam_cancelConfirm")
            Button("Keep invite", role: .cancel) { cancelTarget = nil }
        } message: { row in
            Text("The pending invite for \(row.name) will be withdrawn.")
        }
    }

    /// A member's •••: on the screen on a phone, at the button on a big screen.
    private func memberMenu(_ place: DialogPlace) -> BusinessTeamMemberMenu {
        BusinessTeamMemberMenu(target: $overflowTarget, place: place, onPick: follow)
    }

    private func follow(_ choice: BusinessTeamMemberMenu.Choice, for row: BusinessTeamMemberRow) {
        switch choice {
        case .changeRole: activeSheet = .changeRole(row)
        case .permissions: activeSheet = .permissions(row)
        case .makeOwner:
            transferWord = ""
            transferTarget = row
        case .remove: removeTarget = row
        }
    }

    // MARK: - State body

    /// The team, with whoever is picked beside it on a big screen; a message has the page to itself.
    @ViewBuilder private var page: some View {
        switch viewModel.state {
        case .loading, .loaded:
            ListBesideDetail(opened: opened) { beside in
                withInvite { team(beside: beside) }
            } detail: { userId in
                if let row = viewModel.member(userId) {
                    BusinessTeamMemberPane(row: row, viewModel: viewModel, onOpenProfile: onOpenProfile, onPick: follow)
                }
            } placeholder: {
                BusinessTeamRoles()
            }
        case .empty, .error:
            withInvite { message }
        }
    }

    /// Whoever is open, while they are on the team.
    private var opened: Binding<String?> {
        Binding(
            get: { openedMember.flatMap { viewModel.member($0) }?.userId },
            set: { openedMember = $0 }
        )
    }

    /// The invite button in the corner of the team's own side.
    private func withInvite(@ViewBuilder _ content: () -> some View) -> some View {
        ZStack(alignment: .bottomTrailing) {
            content()
            if inviteEnabled {
                InviteFAB { activeSheet = .invite }
                    .padding(Spacing.s4)
            }
        }
    }

    @ViewBuilder
    private func team(beside: Bool) -> some View {
        if case let .loaded(payload) = viewModel.state {
            loadedScroll(payload, beside: beside)
        } else {
            BusinessTeamLoadingView()
        }
    }

    @ViewBuilder private var message: some View {
        switch viewModel.state {
        case .loading, .loaded:
            EmptyView()
        case .empty:
            EmptyState(
                icon: .users,
                headline: "No teammates yet",
                subcopy: "Invite someone to help run your business. You control what each role can see and do.",
                cta: inviteEnabled
                    ? EmptyState.CTA(title: "Invite a teammate") { await MainActor.run { activeSheet = .invite } }
                    : nil,
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .centeredClearOfFold()
            .accessibilityIdentifier("businessTeam.empty")
        case let .error(message):
            BusinessTeamErrorView(message: message) {
                Task { await viewModel.refresh() }
            }
        }
    }

    private func loadedScroll(_ payload: BusinessTeamContent, beside: Bool) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s4, pinnedViews: []) {
                ForEach(payload.sections) { section in
                    SectionBlock(
                        id: "businessTeam.section.\(section.role.rawValue)",
                        title: section.headerTitle,
                        count: section.rows.count
                    ) {
                        ForEach(section.rows) { row in
                            MemberRowCard(
                                row: row,
                                onOpenProfile: onOpenProfile,
                                onOpenBeside: beside ? openBeside : nil,
                                isOpen: beside && opened.wrappedValue == row.userId,
                                menu: memberMenu
                            ) {
                                overflowTarget = row
                            }
                        }
                    }
                }
                if !payload.pending.isEmpty {
                    SectionBlock(
                        id: "businessTeam.pendingSection",
                        title: "Pending invites",
                        count: payload.pending.count
                    ) {
                        ForEach(payload.pending) { row in
                            PendingRowCard(row: row) {
                                cancelTarget = row
                            }
                        }
                    }
                }
            }
            .padding(Spacing.s4)
            .padding(.bottom, Spacing.s16)
        }
        // A menu left open where the cards have their ••• doesn't come back with it.
        .onChange(of: beside) { overflowTarget = nil }
    }

    private func openBeside(_ row: BusinessTeamMemberRow) {
        openedMember = row.userId
    }

    // MARK: - Sheets

    @ViewBuilder private func sheetBody(_ sheet: TeamSheet) -> some View {
        switch sheet {
        case .invite:
            InviteTeammateWizardView(
                businessId: businessId,
                actorRole: BusinessRole.parse(viewModel.access?.roleBase)
            ) { seat, inviteLink in
                activeSheet = nil
                guard let seat else { return }
                viewModel.handleInvited(seat)
                // The invitee joins only through this link, so it goes straight to the clipboard.
                if let inviteLink {
                    SensitivePasteboard.copy(inviteLink)
                    let name = [seat.displayName, seat.inviteEmail]
                        .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                        .first { !$0.isEmpty } ?? "them"
                    toast = "Invite link copied — share it with \(name)"
                }
            }
        case let .changeRole(row):
            ChangeRoleSheet(
                memberName: row.name,
                currentRole: row.role,
                presets: viewModel.rolePresets
            ) { preset in
                Task { await viewModel.changeRole(userId: row.userId, preset: preset) }
            }
        case let .permissions(row):
            ManagePermissionsSheet(
                memberName: row.name,
                takesOrders: viewModel.access?.permissions.contains(BusinessPermissionCatalog.ordersKey) == true,
                loadPermissions: { await viewModel.memberPermissions(userId: row.userId) },
                toggle: { permission, allowed in
                    await viewModel.togglePermission(
                        userId: row.userId,
                        permission: permission,
                        allowed: allowed
                    )
                }
            )
            // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
            .presentationSizingPageOnIPad()
        }
    }

    // MARK: - Bindings

    private var inviteEnabled: Bool {
        switch viewModel.state {
        case let .loaded(payload): payload.canInvite
        case .empty: true
        default: false
        }
    }

    private var removeBinding: Binding<Bool> {
        Binding(get: { removeTarget != nil }, set: { if !$0 { removeTarget = nil } })
    }

    private var transferBinding: Binding<Bool> {
        Binding(get: { transferTarget != nil }, set: { if !$0 { transferTarget = nil } })
    }

    /// It can't be undone by the person who does it, so it takes the typed word.
    private func transfer(to row: BusinessTeamMemberRow) {
        transferTarget = nil
        guard transferWord.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "transfer" else {
            viewModel.mutationError = "Nothing was changed. To hand the business over, type \u{201C}transfer\u{201D} and try again."
            return
        }
        Task {
            if await viewModel.transferOwnership(to: row) { toast = "\(row.name) owns this business now. You're an admin." }
        }
    }

    private var cancelBinding: Binding<Bool> {
        Binding(get: { cancelTarget != nil }, set: { if !$0 { cancelTarget = nil } })
    }

    /// Which modal sheet is presented. A single enum avoids stacked
    /// `.sheet` modifiers fighting over presentation.
    enum TeamSheet: Identifiable {
        case invite
        case changeRole(BusinessTeamMemberRow)
        case permissions(BusinessTeamMemberRow)

        var id: String {
            switch self {
            case .invite: "invite"
            case let .changeRole(row): "changeRole-\(row.id)"
            case let .permissions(row): "permissions-\(row.id)"
            }
        }
    }
}

// MARK: - Section block

/// One card a row on every iPhone and at the accessibility text sizes; side by side on an iPad and the open Duo.
private struct TeamCardGrid<Cards: View>: View {
    @ViewBuilder let cards: () -> Cards

    var body: some View {
        FoldClearGrid(phone: 1, minimum: 280, spacing: Spacing.s2, content: cards)
    }
}

private struct SectionBlock<Content: View>: View {
    let id: String
    let title: String
    let count: Int
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Text(title.uppercased())
                    .font(.system(size: 10.5, weight: .bold))
                    .tracking(0.8)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                Text("(\(count))")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer()
            }
            TeamCardGrid { content }
        }
        .accessibilityIdentifier(id)
    }
}

// MARK: - Member row

private struct MemberRowCard: View {
    let row: BusinessTeamMemberRow
    let onOpenProfile: (@MainActor (String) -> Void)?
    /// Opens them beside the team: the whole card then, with their profile and what the ••• offers on their page.
    let onOpenBeside: (@MainActor (BusinessTeamMemberRow) -> Void)?
    let isOpen: Bool
    let menu: @MainActor (DialogPlace) -> BusinessTeamMemberMenu
    let onOverflow: () -> Void

    var body: some View {
        Group {
            if let onOpenBeside {
                Button { onOpenBeside(row) } label: {
                    HStack(spacing: Spacing.s2) {
                        identity
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .teamCard(outline: Theme.Color.appBorder)
                    .overlay {
                        if isOpen {
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                .strokeBorder(Theme.Color.business, lineWidth: 2)
                        }
                    }
                    .contentShape(Rectangle())
                    .pointerCardHover(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(isOpen ? .isSelected : [])
            } else {
                alone
            }
        }
        .accessibilityIdentifier("businessTeam.row.\(row.userId)")
    }

    private var alone: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            if let onOpenProfile {
                // The member's photo and name open their profile; the role menu stays on its own button.
                Button { onOpenProfile(row.userId) } label: {
                    identity
                        .contentShape(Rectangle())
                        .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens their profile")
            } else {
                identity
            }
            Spacer(minLength: Spacing.s2)
            if row.canManage {
                OverflowButton(label: row.name, action: onOverflow)
                    .dialogsOpenHere { $0.modifier(menu(.button(row.id))) }
            }
        }
        .teamCard(outline: Theme.Color.appBorder)
    }

    private var identity: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            TeamAvatar(name: row.name, gradient: row.avatarGradient, imageURL: row.avatarURL)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Spacing.s1) {
                    Text(row.name)
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    RolePill(role: row.role)
                }
                if let email = row.email, !email.isEmpty {
                    TeamMetaLine(text: email, icon: .mail)
                }
                if let joined = row.joinedText {
                    TeamMetaLine(text: joined, icon: .clock)
                }
            }
        }
    }
}

// MARK: - Pending row

private struct PendingRowCard: View {
    let row: BusinessTeamPendingRow
    let onCancel: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            TeamAvatar(name: row.name, gradient: gradient, icon: .mail)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Spacing.s1) {
                    Text(row.name)
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    RolePill(role: row.role)
                }
                if let email = row.email, !email.isEmpty {
                    TeamMetaLine(text: email, icon: .mail)
                }
                if let invited = row.invitedText {
                    TeamMetaLine(text: invited, icon: .mailbox)
                }
            }
            Spacer(minLength: Spacing.s2)
            if row.canManage {
                CompactButton(
                    title: "Cancel",
                    variant: .ghost,
                    size: .inlineAction,
                    action: onCancel
                )
                .frame(width: 84)
                .accessibilityIdentifier("businessTeam.pendingCancel.\(row.seatId)")
            }
        }
        .teamCard(outline: Theme.Color.warningBg)
        .accessibilityIdentifier("businessTeam.row.\(row.seatId)")
    }

    private var gradient: GradientPair {
        BusinessTeamAvatarTone.tone(for: row.seatId).gradient
    }
}

// MARK: - Shared row bits

private extension View {
    /// The card a member or an invite stands in.
    func teamCard(outline: Color) -> some View {
        padding(Spacing.s3)
            .frame(minHeight: 60, alignment: .top)
            .background(Theme.Color.appSurface)
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(outline, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}

struct TeamMetaLine: View {
    let text: String
    let icon: PantopusIcon

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s1) {
            Icon(icon, size: 11, color: Theme.Color.appTextSecondary)
            Text(text)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
        }
    }
}

private struct RolePill: View {
    let role: BusinessRole

    var body: some View {
        let palette = role.palette
        HStack(spacing: 3) {
            Icon(role.icon, size: 11, color: palette.foreground)
            Text(role.label)
                .pantopusTextStyle(.caption)
                .foregroundStyle(palette.foreground)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(palette.background)
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
    }
}

struct TeamAvatar: View {
    let name: String
    let gradient: GradientPair
    var icon: PantopusIcon?
    /// The member's photo, over their initials.
    var imageURL: URL?
    var size: CGFloat = 40

    var body: some View {
        ZStack {
            Circle().fill(
                LinearGradient(
                    colors: [gradient.start, gradient.end],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
            if let icon {
                Icon(icon, size: 16, color: Theme.Color.appTextInverse)
            } else {
                Text(initials)
                    .font(.system(size: size * 0.325, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            AvatarPhoto(url: imageURL)
        }
        .frame(width: size, height: size)
    }

    private var initials: String {
        name.split(separator: " ").prefix(2).map { $0.prefix(1) }.joined().uppercased()
    }
}

private struct OverflowButton: View {
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Icon(.moreHorizontal, size: 20, color: Theme.Color.appTextSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("More actions for \(label)")
        .accessibilityIdentifier("businessTeam.overflow")
    }
}

private struct InviteFAB: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Icon(.userPlus, size: 22, color: Theme.Color.appTextInverse)
                .frame(width: 52, height: 52)
                .background(Theme.Color.businessSolid)
                .clipShape(Circle())
                .pantopusShadow(.primary)
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Invite teammate")
        .accessibilityIdentifier("businessTeam.inviteBtn")
        .offersKeys(create: AppCommandAction(title: "Invite to the Team") { action() })
    }
}

// MARK: - Loading + error

private struct BusinessTeamLoadingView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                ForEach(0..<2, id: \.self) { _ in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        Shimmer(width: 90, height: 12, cornerRadius: Radii.sm)
                        TeamCardGrid {
                            ForEach(0..<2, id: \.self) { _ in card }
                        }
                    }
                }
            }
            .padding(Spacing.s4)
        }
        .accessibilityIdentifier("businessTeam.loading")
    }

    private var card: some View {
        HStack(spacing: Spacing.s3) {
            Shimmer(width: 40, height: 40, cornerRadius: Radii.pill)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Shimmer(width: 160, height: 14)
                Shimmer(width: 120, height: 12)
            }
            Spacer()
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
    }
}

private struct BusinessTeamErrorView: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load your team")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            PrimaryButton(title: "Try again") { await MainActor.run { retry() } }
                .frame(maxWidth: 240)
        }
        .padding(Spacing.s6)
        .centeredClearOfFold()
        .accessibilityIdentifier("businessTeam.error")
    }
}

#Preview("Loaded") {
    NavigationStack {
        BusinessTeamView(
            businessId: "preview-business",
            viewModel: BusinessTeamViewModel(
                businessId: "preview-business",
                seed: .sample
            )
        )
    }
}
