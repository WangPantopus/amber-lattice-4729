//
//  ManagePermissionsSheet.swift
//  Pantopus
//
//  Presented from a member row's overflow → "Manage permissions". Fetches
//  the member's effective permission set
//  (`GET /api/businesses/:id/members/:userId/permissions`) and lets the
//  owner toggle a curated set of scoped permissions
//  (`POST …/permissions`). Toggles are optimistic with rollback.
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

/// Local load state for the sheet.
private enum PermissionsLoad: Equatable {
    case loading
    case loaded
    case error(String)
}

public struct ManagePermissionsSheet: View {
    @Environment(\.dismiss) private var dismiss

    private let memberName: String
    private let takesOrders: Bool
    private let loadPermissions: () async -> BusinessPermissionLoadResult
    private let toggle: (String, Bool) async -> Bool

    @State private var load: PermissionsLoad = .loading
    @State private var granted: Set<String> = []
    @State private var inFlight: Set<String> = []
    @State private var saveError: String?

    public init(
        memberName: String,
        takesOrders: Bool = false,
        loadPermissions: @escaping () async -> BusinessPermissionLoadResult,
        toggle: @escaping (String, Bool) async -> Bool
    ) {
        self.memberName = memberName
        self.takesOrders = takesOrders
        self.loadPermissions = loadPermissions
        self.toggle = toggle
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
        .task { await reload() }
        .alert("Couldn't confirm permission change", isPresented: Binding(
            get: { saveError != nil },
            set: { if !$0 { saveError = nil } }
        )) {
            Button("OK") { saveError = nil }
        } message: {
            Text(saveError ?? "Please try again.")
        }
    }

    @ViewBuilder private var content: some View {
        switch load {
        case .loading:
            WideColumns {
                ForEach(0..<6, id: \.self) { index in
                    Shimmer(height: 48, cornerRadius: Radii.md)
                        .padding(.top, index == 0 ? Spacing.s0 : Spacing.s3)
                        .placeColumn(index < 3 ? .leading : .trailing, order: index, trimsTop: index == 0 ? Spacing.s0 : Spacing.s3)
                }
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
                PrimaryButton(title: "Try again") { await reload() }
                    .frame(maxWidth: 240)
            }
            .padding(Spacing.s6)
            .frame(maxHeight: .infinity)
        case .loaded:
            loadedList
        }
    }

    private var loadedList: some View {
        let groups = BusinessPermissionCatalog.visibleGroups(plansBusiness: PlansFlags.shared.business)
        return ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Fine-tune what \(memberName) can do. These override their role defaults.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)

                WideColumns {
                    ForEach(Array(groups.enumerated()), id: \.element) { index, group in
                        let options = BusinessPermissionCatalog.visibleOptions(
                            in: group,
                            publicScheduling: LaunchFeatures.publicScheduling,
                            takesOrders: takesOrders || granted.contains(BusinessPermissionCatalog.ordersKey)
                        )
                        if !options.isEmpty {
                            // The gap under the group above it; a column's first group starts level with the other's.
                            let gap = index == 0 ? Spacing.s0 : Spacing.s4
                            groupCard(group, options: options)
                                .padding(.top, gap)
                                .placeColumn(BusinessPermissionCatalog.column(of: group), order: index, trimsTop: gap)
                        }
                    }
                }
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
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
                        isOn: granted.contains(option.key),
                        isBusy: inFlight.contains(option.key)
                    ) { newValue in
                        Task { await apply(option: option, newValue: newValue) }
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

    private func reload() async {
        load = .loading
        switch await loadPermissions() {
        case let .success(permissions):
            granted = Set(permissions)
            load = .loaded
        case let .failure(error):
            load = .error(error.message)
        }
    }

    private func apply(option: BusinessPermissionOption, newValue: Bool) async {
        guard !inFlight.contains(option.key) else { return }
        let wasGranted = granted.contains(option.key)
        inFlight.insert(option.key)
        if newValue { granted.insert(option.key) } else { granted.remove(option.key) }
        let ok = await toggle(option.key, newValue)
        if !ok {
            if wasGranted { granted.insert(option.key) } else { granted.remove(option.key) }
            saveError = "Reopen permissions to check the latest state, then try again."
        }
        inFlight.remove(option.key)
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
