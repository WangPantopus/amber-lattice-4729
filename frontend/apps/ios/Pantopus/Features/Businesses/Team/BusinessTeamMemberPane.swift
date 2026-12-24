//
//  BusinessTeamMemberPane.swift
//  Pantopus
//
//  Beside the team on a big screen: what each role can do, and once someone is picked, their role and every switch of
//  what they may do, with what their card's ••• offers elsewhere. Phones, the closed Duo and narrow windows keep the
//  cards alone, with the ••• and its sheets.
//

import SwiftUI

/// The teammate open beside the team.
struct BusinessTeamMemberPane: View {
    let row: BusinessTeamMemberRow
    let takesOrders: Bool
    /// Their profile, from their photo and name.
    let onOpenProfile: (@MainActor (String) -> Void)?
    let onPick: @MainActor (BusinessTeamMemberMenu.Choice, BusinessTeamMemberRow) -> Void
    /// Grows when what they may do can have changed (`BusinessTeamViewModel.rightsRead`).
    private let rightsRead: Int
    @State private var permissions: MemberPermissionsModel
    /// The role the switches in view were read for.
    @State private var readRole: BusinessRole?

    /// When the switches are read again.
    private struct Rights: Equatable {
        let role: BusinessRole
        let canManage: Bool
        let read: Int
    }

    init(
        row: BusinessTeamMemberRow,
        viewModel: BusinessTeamViewModel,
        onOpenProfile: (@MainActor (String) -> Void)?,
        onPick: @escaping @MainActor (BusinessTeamMemberMenu.Choice, BusinessTeamMemberRow) -> Void
    ) {
        self.row = row
        takesOrders = viewModel.access?.permissions.contains(BusinessPermissionCatalog.ordersKey) == true
        self.onOpenProfile = onOpenProfile
        self.onPick = onPick
        rightsRead = viewModel.rightsRead
        let userId = row.userId, name = row.name
        _permissions = State(initialValue: MemberPermissionsModel(
            loadPermissions: { await viewModel.memberPermissions(userId: userId) },
            toggle: { await viewModel.togglePermission(of: name, userId: userId, permission: $0, allowed: $1) }
        ))
    }

    var body: some View {
        ScrollView {
            WideColumns {
                person
                    .placeColumn(.leading, order: 0)
                role
                    .padding(.top, Spacing.s5)
                    .placeColumn(.leading, order: 1, trimsTop: Spacing.s5)
                if row.canManage {
                    switches
                    lastSteps
                        .padding(.top, Spacing.s5)
                        .placeColumn(.trailing, order: 20, trimsTop: Spacing.s5)
                }
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        .wideColumnsScreen()
        .readableColumn()
        // A pull here reads the whole team again, their role too: the team's own `.refreshable` serves both sides.
        .task(id: Rights(role: row.role, canManage: row.canManage, read: rightsRead)) {
            guard row.canManage else { return }
            // The same role: the switches stay in view while they are read again. A new one brings its own defaults.
            await permissions.reload(quietly: readRole == row.role)
            if !Task.isCancelled { readRole = row.role }
        }
        // One switch can move another ("Answer messages" follows "Manage gigs"), and one refused is read as it stands.
        .onChange(of: permissions.inFlight.isEmpty) { _, isDone in
            if isDone { Task { await permissions.reload(quietly: true) } }
        }
        .accessibilityIdentifier("businessTeam.member")
    }

    // MARK: - Who they are

    private var person: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            TeamAvatar(name: row.name, gradient: row.avatarGradient, imageURL: row.avatarURL, size: 56)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.name)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let email = row.email, !email.isEmpty { TeamMetaLine(text: email, icon: .mail) }
                if let joined = row.joinedText { TeamMetaLine(text: joined, icon: .clock) }
                if let onOpenProfile {
                    wordButton("View profile") { onOpenProfile(row.userId) }
                        .accessibilityIdentifier("businessTeam.member.profile")
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s4)
        .modifier(TeamPaneCard())
    }

    // MARK: - Their role

    private var role: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            heading("Role")
            HStack(spacing: Spacing.s3) {
                TeamRoleLine(role: row.role)
                if row.canManage {
                    wordButton("Change") { onPick(.changeRole, row) }
                        .accessibilityLabel("Change role")
                        .accessibilityIdentifier("businessTeam.changeRole")
                }
            }
            .padding(Spacing.s3)
            .modifier(TeamPaneCard())
            if row.canManage {
                Text("Fine-tune what \(row.name) can do. These override their role defaults.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: - What they may do

    @ViewBuilder private var switches: some View {
        switch permissions.load {
        case .loading:
            MemberPermissionBars(firstOrder: 2)
        case let .error(message):
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(message)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                wordButton("Try again") { Task { await permissions.reload() } }
            }
            .padding(Spacing.s4)
            .modifier(TeamPaneCard())
            .padding(.top, Spacing.s5)
            .placeColumn(.trailing, order: 2, trimsTop: Spacing.s5)
        case .loaded:
            // Who runs the business stands with its customers and its money: the person and their role head the other
            // column.
            MemberPermissionGroups(model: permissions, takesOrders: takesOrders, firstOrder: 2) { group in
                group == "Team" ? .trailing : BusinessPermissionCatalog.column(of: group)
            }
        }
    }

    // MARK: - Handing over and leaving

    private var lastSteps: some View {
        VStack(spacing: Spacing.s0) {
            if row.canBecomeOwner {
                step("Make owner", icon: .crown, ink: Theme.Color.appText, identifier: "businessTeam.transfer") {
                    onPick(.makeOwner, row)
                }
                Divider().background(Theme.Color.appBorderSubtle)
                    .padding(.leading, Spacing.s3)
            }
            step("Remove from team", icon: .userMinus, ink: Theme.Color.error, identifier: "businessTeam.remove") {
                onPick(.remove, row)
            }
        }
        .modifier(TeamPaneCard())
    }

    private func step(
        _ title: String,
        icon: PantopusIcon,
        ink: Color,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, color: ink)
                Text(title)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(ink)
                Spacer(minLength: Spacing.s2)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func wordButton(_ title: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.business)
                .fixedSize()
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
    }

    private func heading(_ title: String) -> some View {
        Text(title.uppercased())
            .font(.system(size: 10.5, weight: .bold))
            .tracking(0.8)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Beside the team until someone is picked: what each role can do.
struct BusinessTeamRoles: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("What each role can do")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text("Pick someone to see their role and what they may do.")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(BusinessRole.allCases, id: \.self) { TeamRoleLine(role: $0) }
            }
        }
        .padding(Spacing.s5)
        .modifier(TeamPaneCard())
        .frame(maxWidth: 460)
        .padding(Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessTeam.roles")
    }
}

/// A role's mark, its name and what it can do, as the invite says it.
private struct TeamRoleLine: View {
    let role: BusinessRole

    var body: some View {
        HStack(spacing: Spacing.s3) {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(role.palette.background)
                .frame(width: 40, height: 40)
                .overlay { Icon(role.icon, size: 20, color: role.palette.foreground) }
            VStack(alignment: .leading, spacing: 2) {
                Text(role.label)
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(role.tileSubcopy)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: Spacing.s0)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct TeamPaneCard: ViewModifier {
    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}
