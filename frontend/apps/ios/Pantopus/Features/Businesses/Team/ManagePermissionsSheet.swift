//
//  ManagePermissionsSheet.swift
//  Pantopus
//
//  Presented from a member row's overflow → "Manage permissions". Fetches
//  the member's effective permission set
//  (`GET /api/businesses/:id/members/:userId/permissions`) and lets the
//  owner toggle a curated set of scoped permissions
//  (`POST …/permissions`). Toggles are optimistic with rollback.
//  Beside the team on a big screen the same switches are part of the
//  member's page (`BusinessTeamMemberPane`).
//

import SwiftUI

/// One togglable permission with a human label, grouped by area.
struct BusinessPermissionOption: Identifiable, Hashable {
    let key: String
    let label: String
    let group: String
    var id: String {
        key
    }
}

/// The curated catalog the sheet exposes. A faithful subset of the
/// backend's permission vocabulary (see `businessPermissions.js`) — the
/// management-relevant grants an owner is most likely to tune per member.
enum BusinessPermissionCatalog {
    static let options: [BusinessPermissionOption] = [
        BusinessPermissionOption(key: "profile.edit", label: "Edit profile", group: "Profile & pages"),
        BusinessPermissionOption(key: "pages.publish", label: "Publish pages", group: "Profile & pages"),
        BusinessPermissionOption(key: "catalog.manage", label: "Manage catalog", group: "Catalog & gigs"),
        BusinessPermissionOption(key: "gigs.manage", label: "Manage gigs", group: "Catalog & gigs"),
        BusinessPermissionOption(key: "plans.post", label: "Post plans", group: plansGroup),
        BusinessPermissionOption(key: "plans.manage", label: "Run plans", group: plansGroup),
        BusinessPermissionOption(key: "reviews.respond", label: "Respond to reviews", group: "Customers"),
        BusinessPermissionOption(key: "inbox.reply", label: "Answer messages", group: "Customers"),
        BusinessPermissionOption(key: ordersKey, label: "Handle orders", group: "Customers"),
        BusinessPermissionOption(key: "quotes.manage", label: "Send quotes", group: "Customers"),
        BusinessPermissionOption(key: bookingsKey, label: "Manage bookings", group: "Customers"),
        BusinessPermissionOption(key: "team.invite", label: "Invite teammates", group: "Team"),
        BusinessPermissionOption(key: "team.manage", label: "Manage team", group: "Team"),
        BusinessPermissionOption(key: "finance.manage", label: "Manage finances", group: "Money"),
        BusinessPermissionOption(key: "insights.view", label: "View insights", group: "Money")
    ]

    /// Group keys in stable display order.
    static let groupOrder: [String] = ["Profile & pages", "Catalog & gigs", plansGroup, "Customers", "Team", "Money"]

    /// Plans with businesses: posting a plan as the business and running its
    /// plans (asks, invitations, changes, cancelling). Shown only while
    /// `plans_business` is on for the viewer, so the sheet is today's otherwise.
    static let plansGroup = "Plans"

    /// On a sheet wide enough for two columns: what the business shows and who runs it on the left, its customers and
    /// its money on the right. In one column the groups follow each other in `groupOrder`.
    static func column(of group: String) -> PlaceColumn {
        ["Customers", "Money"].contains(group) ? .trailing : .leading
    }

    /// The groups to draw: Plans only while Plans with businesses is on.
    static func visibleGroups(plansBusiness: Bool) -> [String] {
        plansBusiness ? groupOrder : groupOrder.filter { $0 != plansGroup }
    }

    /// Changing the business's bookings (business Wave C). Shown only while online booking (`public_scheduling`) is in
    /// this build.
    static let bookingsKey = "bookings.manage"

    /// Working the order queue (business Wave D). Shown once the server knows it: whoever holds every permission has it.
    static let ordersKey = "orders.manage"

    /// A group's rows to draw: Manage bookings only while online booking is on, Handle orders only from a server that
    /// takes them.
    static func visibleOptions(in group: String, publicScheduling: Bool, takesOrders: Bool) -> [BusinessPermissionOption] {
        options.filter { $0.group == group && (publicScheduling || $0.key != bookingsKey) && (takesOrders || $0.key != ordersKey) }
    }
}

/// What one member may do, read and then changed a switch at a time: the sheet's, and their page's beside the team.
@Observable
@MainActor
final class MemberPermissionsModel {
    enum Load: Equatable {
        case loading
        case loaded
        case error(String)
    }

    private(set) var load: Load = .loading
    private(set) var granted: Set<String> = []
    private(set) var inFlight: Set<String> = []
    /// The last switch couldn't be confirmed.
    var couldNotSave = false
    /// What was switched since the last read began: that read's answer may be older.
    @ObservationIgnored private var switched: [String: Bool] = [:]
    /// Only the last read's answer counts.
    @ObservationIgnored private var reads = 0

    private let loadPermissions: () async -> BusinessPermissionLoadResult
    private let toggle: (String, Bool) async -> Bool

    init(
        loadPermissions: @escaping () async -> BusinessPermissionLoadResult,
        toggle: @escaping (String, Bool) async -> Bool
    ) {
        self.loadPermissions = loadPermissions
        self.toggle = toggle
    }

    /// `quietly` keeps the switches in view while they are read again.
    func reload(quietly: Bool = false) async {
        if !quietly { load = .loading }
        reads += 1
        let read = reads
        switched = switched.filter { inFlight.contains($0.key) }
        let answer = await loadPermissions()
        // Asked again meanwhile, or the page has gone.
        guard !Task.isCancelled, read == reads else { return }
        switch answer {
        case let .success(permissions):
            var now = Set(permissions)
            for (key, allowed) in switched {
                if allowed { now.insert(key) } else { now.remove(key) }
            }
            granted = now
            load = .loaded
        case let .failure(error):
            load = .error(error.message)
        }
    }

    func apply(_ option: BusinessPermissionOption, newValue: Bool) async {
        guard !inFlight.contains(option.key) else { return }
        let wasGranted = granted.contains(option.key)
        inFlight.insert(option.key)
        switched[option.key] = newValue
        if newValue { granted.insert(option.key) } else { granted.remove(option.key) }
        let ok = await toggle(option.key, newValue)
        if !ok {
            switched[option.key] = nil
            if wasGranted { granted.insert(option.key) } else { granted.remove(option.key) }
            couldNotSave = true
        }
        inFlight.remove(option.key)
    }
}

public struct ManagePermissionsSheet: View {
    @Environment(\.dismiss) private var dismiss

    private let memberName: String
    private let takesOrders: Bool
    @State private var model: MemberPermissionsModel

    public init(
        memberName: String,
        takesOrders: Bool = false,
        loadPermissions: @escaping () async -> BusinessPermissionLoadResult,
        toggle: @escaping (String, Bool) async -> Bool
    ) {
        self.memberName = memberName
        self.takesOrders = takesOrders
        _model = State(initialValue: MemberPermissionsModel(loadPermissions: loadPermissions, toggle: toggle))
    }

    public var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Permissions")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Done") { dismiss() }
                            .accessibilityIdentifier("businessTeam.permissionsDone")
                    }
                }
        }
        .closesOnEscape("Done") { dismiss() }
        .accessibilityIdentifier("businessTeam.permissionsSheet")
        .task { await model.reload() }
        .alert("Couldn't confirm permission change", isPresented: $model.couldNotSave) {
            Button("OK") {}
        } message: {
            Text("Reopen permissions to check the latest state, then try again.")
        }
    }

    @ViewBuilder private var content: some View {
        switch model.load {
        case .loading:
            WideColumns {
                MemberPermissionBars()
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
            .frame(maxHeight: .infinity, alignment: .top)
        case let .error(message):
            VStack(spacing: Spacing.s4) {
                Icon(.alertCircle, size: 40, color: Theme.Color.error)
                Text(message)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                PrimaryButton(title: "Try again") { await model.reload() }
                    .frame(maxWidth: 240)
            }
            .padding(Spacing.s6)
            .frame(maxHeight: .infinity)
        case .loaded:
            loadedList
        }
    }

    private var loadedList: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Fine-tune what \(memberName) can do. These override their role defaults.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)

                WideColumns { MemberPermissionGroups(model: model, takesOrders: takesOrders) }
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
    }
}

/// The switches by area, each area a section of the `WideColumns` around it.
struct MemberPermissionGroups: View {
    let model: MemberPermissionsModel
    let takesOrders: Bool
    /// Its first section's place among the sections around it.
    var firstOrder = 0
    var column: (String) -> PlaceColumn = BusinessPermissionCatalog.column(of:)

    var body: some View {
        let groups = BusinessPermissionCatalog.visibleGroups(plansBusiness: PlansFlags.shared.business)
        ForEach(Array(groups.enumerated()), id: \.element) { index, group in
            let options = BusinessPermissionCatalog.visibleOptions(
                in: group,
                publicScheduling: LaunchFeatures.publicScheduling,
                takesOrders: takesOrders || model.granted.contains(BusinessPermissionCatalog.ordersKey)
            )
            if !options.isEmpty {
                // The gap under what is above it; a column's first group starts level with the other's.
                let order = firstOrder + index
                let gap = order == 0 ? Spacing.s0 : Spacing.s4
                groupCard(group, options: options)
                    .padding(.top, gap)
                    .placeColumn(column(group), order: order, trimsTop: gap)
            }
        }
    }

    private func groupCard(_ group: String, options: [BusinessPermissionOption]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(group.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.8)
                .foregroundStyle(Theme.Color.appTextSecondary)
            VStack(spacing: Spacing.s0) {
                ForEach(Array(options.enumerated()), id: \.element.id) { index, option in
                    PermissionToggleRow(
                        option: option,
                        isOn: model.granted.contains(option.key),
                        isBusy: model.inFlight.contains(option.key)
                    ) { newValue in
                        Task { await model.apply(option, newValue: newValue) }
                    }
                    if index < options.count - 1 {
                        Divider().background(Theme.Color.appBorderSubtle)
                            .padding(.leading, Spacing.s3)
                    }
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }
}

/// The switches' shape while they are read, in the same two columns.
struct MemberPermissionBars: View {
    /// Its first bar's place among the sections around it.
    var firstOrder = 0

    var body: some View {
        ForEach(0..<6, id: \.self) { index in
            let order = firstOrder + index
            let gap = order == 0 ? Spacing.s0 : Spacing.s3
            Shimmer(height: 48, cornerRadius: Radii.md)
                .padding(.top, gap)
                .placeColumn(index < 3 ? .leading : .trailing, order: order, trimsTop: gap)
        }
    }
}

private struct PermissionToggleRow: View {
    let option: BusinessPermissionOption
    let isOn: Bool
    let isBusy: Bool
    let onToggle: (Bool) -> Void

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Text(option.label)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appText)
            Spacer()
            Toggle("", isOn: Binding(
                get: { isOn },
                set: { onToggle($0) }
            ))
            .labelsHidden()
            .accessibilityLabel(option.label)
            .tint(Theme.Color.business)
            .disabled(isBusy)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .accessibilityIdentifier("businessTeam.permission.\(option.key)")
    }
}

#Preview {
    ManagePermissionsSheet(
        memberName: "Dana Okafor",
        loadPermissions: { .success(["profile.edit", "reviews.respond", "insights.view"]) },
        toggle: { _, _ in true }
    )
}
