//
//  HomeSettingsViewModel.swift
//  Pantopus
//
//  P5.1 / A14.1 — `GroupedListDataSource` for the per-home Settings
//  index. This is a NAVIGATION index (chevron rows that route to the
//  Address / Photos / People / … sub-screens), not a settings form —
//  there is no settings `PATCH` here.
//
//  Block 2A wiring: the live path (no explicit `frame`) fetches the
//  real home so the identity card shows `home.name` + address, and the
//  People row's subtext reflects the real member / pending counts from
//  the same `GET /:id/occupants` the Members screen uses. Rows whose
//  subtext has no backend source are left bare rather than faked. An
//  explicit `frame` keeps the view-model local (the preview / snapshot
//  seam) and reproduces the original sample frames verbatim.
//
//  The one mutation this screen owns is the inline rename on the
//  identity card — RN's nickname editor
//  (`src/app/homes/[id]/settings/index.tsx:89-108`) — which PATCHes
//  `/api/homes/:id`. Everything else is still navigation.
//
//  Instant Screens: the Home (shared with the dashboard), its occupants and
//  your access go through the screen store (Homes, 2 minutes, topic
//  `home:{id}`), so coming back from a sub-screen shows the index at once
//  and asks again only once it is out of date. Only an owner's or household
//  member's open-ended access, as the Home dashboard last confirmed it, sees
//  the copy before the re-check (`HomeCopyGate`).
//

import Foundation
import Observation

/// Sentinel routes the per-home Settings index can ask its host to
/// push. Mirrors the global `SettingsRoute` shape but scoped to a
/// single home.
public enum HomeSettingsRoute: Sendable, Hashable {
    case address
    case propertyDetails
    case photos
    case documents
    case accessCodes
    case trustedNeighbors
    case security
    /// A14.2 (policy variant) — per-home ownership security policy (`/api/homes/:id/security`), not `.security`'s 9 toggles.
    case ownershipSecurity
    case people
    /// Somebody who moves in, and somebody who comes by for a time.
    case invite, guestPasses
    case homeNotifications
    case leaveHome
    case cancelClaim
}

@Observable
@MainActor
public final class HomeSettingsViewModel: GroupedListDataSource {
    public var title: String {
        "Home settings"
    }

    public private(set) var footerCaption: String?

    public private(set) var state: GroupedListState = .loading
    public var refreshFailureMessage: String?
    public private(set) var staleNotice: String?

    public let homeId: String
    /// Identity strip above the first group. Seeded from sample for previews; replaced with real `home.name` +
    /// verification chip once the live fetch resolves.
    public private(set) var identity: HomeSettingsSampleData.Identity

    /// Established vs newly-claimed shape. Seeded for previews; derived
    /// from `isPendingOwner` / `pendingClaimId` on the live path.
    private var frame: HomeSettingsSampleData.Frame

    // MARK: - Inline rename (RN nickname editor)

    /// True when the viewer may rename this home. Mirrors RN's `canEdit`
    /// (`settings/index.tsx:47`): owner, or an IAM role/permission that
    /// carries `home.edit`. The backend enforces the same gate on
    /// `PATCH /api/homes/:id` (`home.js:3110`).
    public private(set) var canEditHome = false
    /// "Invite someone" and "Guest passes" are for viewers with `members.manage` (the server answers everyone else
    /// 403). Shown when `GET /:id/me` didn't load, as before.
    private var showsGuestPasses = true
    /// The viewer's effective permissions from `GET /:id/me`, so rows the
    /// server would refuse (Privacy, Access codes, People…) aren't offered.
    /// Nil when `/me` didn't load: every row shows, as before.
    private var viewerAccess: HomeAccessDTO?
    /// True while the identity card renders the text field instead of the home name.
    public private(set) var isRenaming = false
    /// Draft the text field binds to.
    public var renameDraft = ""
    /// The Home's own name ("" when it has none). The identity card shows the
    /// address in that case, but the editor starts from, and compares with,
    /// the real name, so an untouched save never stores the address as a name.
    private var currentName = ""
    public private(set) var isSavingName = false
    /// Inline error under the field when the PATCH fails.
    public private(set) var renameError: String?

    /// Non-nil → preview / test seam (project the sample frame, no fetch).
    private let sampleFrame: HomeSettingsSampleData.Frame?
    private let client: APIClient
    private let store: ScreenStore

    /// Row subtexts resolved for the active frame. The seeded path fills
    /// every slot from the sample fixture; the live path fills only the
    /// slots a real endpoint backs and leaves the rest `nil`.
    private struct RowSubtexts {
        var address: String?
        var propertyDetails: String?
        var photos: String?
        var documents: String?
        var accessCodes: String?
        var trustedNeighbors: String?
        var privacy: String?
        var people: String?
        var guestPasses: String?
        var notifications: String?
    }

    private var subtexts: RowSubtexts

    private static let routeByRowId: [String: HomeSettingsRoute] = [
        "address": .address,
        "propertyDetails": .propertyDetails,
        "photos": .photos,
        "documents": .documents,
        "accessCodes": .accessCodes,
        "trustedNeighbors": .trustedNeighbors,
        "privacy": .security,
        "ownershipSecurity": .ownershipSecurity,
        "people": .people,
        "invite": .invite,
        "guestPasses": .guestPasses,
        "homeNotifications": .homeNotifications,
        "leaveHome": .leaveHome,
        "cancelClaim": .cancelClaim
    ]

    private let onNavigate: @MainActor (HomeSettingsRoute) -> Void

    init(
        homeId: String,
        frame: HomeSettingsSampleData.Frame? = nil,
        client: APIClient = .shared,
        onNavigate: @escaping @MainActor (HomeSettingsRoute) -> Void = { _ in }
    ) {
        self.homeId = homeId
        sampleFrame = frame
        self.client = client
        store = ScreenStore.store(for: client)
        self.onNavigate = onNavigate
        let resolved = frame ?? HomeSettingsSampleData.frame(forHomeId: homeId)
        self.frame = resolved
        identity = HomeSettingsSampleData.identity(for: resolved)
        footerCaption = HomeSettingsSampleData.footer(for: resolved)
        subtexts = Self.sampleSubtexts(for: resolved)
        // The store's copy shows in the first frame (Instant Screens), for household access only.
        if frame == nil { showCopy() }
    }

    public func load() async {
        // Preview / test seam: an explicit sample frame keeps the
        // view-model purely local so snapshots reproduce verbatim.
        if let sampleFrame {
            frame = sampleFrame
            identity = HomeSettingsSampleData.identity(for: sampleFrame)
            footerCaption = HomeSettingsSampleData.footer(for: sampleFrame)
            subtexts = Self.sampleSubtexts(for: sampleFrame)
            state = .loaded(groups())
            return
        }

        await fetch(force: false)
    }

    private var showsContent: Bool {
        if case .loaded = state { return true }
        return false
    }

    /// The index as last read, when it may show before the re-check.
    private func showCopy() {
        if let copy = HomeSettingsStoreReads.copy(homeId: homeId, store: store) { show(copy) }
    }

    private func show(_ reads: HomeSettingsReads) {
        apply(detail: reads.detail, occupants: reads.occupants, access: reads.access)
        staleNotice = reads.refreshNotice
        state = .loaded(groups())
    }

    private func fetch(force: Bool) async {
        let household = HomeCopyGate.showsCopy(homeId: homeId, store: store)
        // Without household access in hand, every visit waits for the server.
        let read = force || !household
        if !read { showCopy() }
        if !showsContent { state = .loading }
        do {
            try await show(HomeSettingsStoreReads.read(homeId: homeId, store: store, force: read, household: household))
        } catch is CancellationError {
            return
        } catch {
            let message = "We couldn't load this home's settings. Check your connection and try again."
            guard showsContent, !ScreenStore.isRefusal(error) else {
                state = .error(message: message)
                return
            }
            // The index stays; the "Couldn't refresh" line says how old it is.
            if force { refreshFailureMessage = message }
            staleNotice = store.peek(HomesEndpoints.detail(homeId: homeId), as: HomeDetailResponse.self)?.refreshNotice
        }
    }

    // MARK: - Inline rename

    /// Swap the identity card's name for the text field. No-op when the
    /// viewer can't edit — RN disables the row the same way.
    public func beginRenaming() {
        guard canEditHome, !isSavingName else { return }
        renameDraft = currentName
        renameError = nil
        isRenaming = true
    }

    /// Discard the draft and drop back to the read-only name — RN's
    /// close button (`settings/index.tsx:103`).
    public func cancelRenaming() {
        isRenaming = false
        renameDraft = currentName
        renameError = nil
    }

    /// `PATCH /api/homes/:id` with the trimmed draft, then re-read the
    /// home so every derived caption follows the new name. An unchanged
    /// draft saves nothing; an empty one clears the name (the server stores
    /// null and the Home shows its address), as the web Settings tab does.
    public func saveRenaming() async {
        let trimmed = renameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canEditHome, !isSavingName else { return }
        guard trimmed != currentName else {
            isRenaming = false
            renameError = nil
            return
        }
        guard trimmed.count <= Self.nameMaxLength else {
            renameError = "Keep the name to \(Self.nameMaxLength) characters or fewer."
            return
        }
        isSavingName = true
        renameError = nil
        defer { isSavingName = false }
        do {
            _ = try await client.request(
                HomeSettingsEndpoints.updateHome(
                    homeId: homeId,
                    request: UpdateHomeRequest(name: trimmed)
                ),
                as: UpdateHomeResponse.self
            )
            isRenaming = false
            // Your rename: this Home's entries and the home lists are out of date.
            store.markStale(topics: [ScreenTopic.home(homeId), ScreenTopic.homes])
            await fetch(force: true)
        } catch {
            renameError = (error as? APIError)?.errorDescription
                ?? "Couldn't rename this home. Try again."
        }
    }

    /// `updateHomeSchema`'s `name: Joi.string().max(120)`
    /// (`backend/routes/home.js:143`).
    static let nameMaxLength = 120

    public func tapRow(_ rowId: String) async {
        guard let route = Self.routeByRowId[rowId] else { return }
        onNavigate(route)
    }

    public func toggleRow(_: String, isOn _: Bool) async {}
    public func selectRadio(_: String) async {}
    public func setSlider(_: String, index _: Int) async {}

    // MARK: - Live mapping

    private func apply(detail: HomeDetail, occupants: OccupantsResponse?, access: HomeAccessDTO?) {
        let isPending = detail.isPendingOwner || detail.pendingClaimId != nil
        frame = isPending ? .pending : .populated
        canEditHome = Self.canEdit(detail: detail, access: access)
        showsGuestPasses = access?.canManageMembers ?? true
        viewerAccess = access

        currentName = detail.base.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let homeName = detail.base.name?.nonEmpty
            ?? detail.base.address?.nonEmpty
            ?? "This home"
        // The chip and footer describe this viewer's real standing: the detail
        // payload carries their owner_status / occupancy verification and role.
        let verified = detail.ownershipStatus == "verified" || detail.residencyStatus == "verified"
        // An invitation or a manager's approval gives household access, not a
        // verified address (F3b), and neither does a claim, so it doesn't read as "Verified".
        let householdOnly = verified && detail.ownershipStatus != "verified"
            && ["household", "claim"].contains(detail.residencySource ?? "")
        // A pending owner who verified the address by mail (founder option 4) reads as
        // verified; the footer still says the claim is pending.
        identity = HomeSettingsSampleData.Identity(
            homeName: homeName,
            addressChipLabel: householdOnly ? "Household access" : verified ? "Verified" : (isPending ? "Verifying" : "Unverified"),
            addressChipTone: householdOnly ? .info : verified ? .success : .warning
        )
        footerCaption = "\(homeName) · \(isPending ? "Claim pending" : Self.roleLabel(detail: detail, access: access))"

        var resolved = RowSubtexts()
        resolved.address = Self.addressLine(for: detail.base)
        resolved.propertyDetails = Self.humanizedHomeType(detail.base.homeType)
        resolved.people = Self.peopleSubtext(occupants: occupants)
        subtexts = resolved
        if !isRenaming { renameDraft = currentName }
    }

    /// Human label for the viewer's role in this home (owner, else their role_base).
    private static func roleLabel(detail: HomeDetail, access: HomeAccessDTO?) -> String {
        if access?.isOwner == true || detail.isOwner { return "Owner" }
        guard let base = access?.roleBase ?? detail.roleBase, !base.isEmpty else { return "Member" }
        let words = base.replacingOccurrences(of: "_", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    /// The owner, or the effective `home.edit` permission from `GET /:id/me` — the right
    /// `PATCH /api/homes/:id` checks. A role name alone doesn't grant it (the seeded admin role has
    /// no `home.edit`, and the server refuses its rename with 403). `/me` is best-effort, so fall
    /// back to the detail payload's `isOwner`.
    private static func canEdit(detail: HomeDetail, access: HomeAccessDTO?) -> Bool {
        guard let access else { return detail.isOwner }
        if access.isOwner || detail.isOwner { return true }
        return access.permissions.contains("home.edit")
    }

    private static func addressLine(for home: HomeDTO) -> String? {
        guard let street = home.address?.nonEmpty else { return nil }
        let line = [street, home.address2?.nonEmpty].compactMap { $0 }.joined(separator: " ")
        if let city = home.city?.nonEmpty {
            return "\(line), \(city)"
        }
        return line
    }

    private static func humanizedHomeType(_ raw: String?) -> String? {
        guard let raw = raw?.nonEmpty else { return nil }
        return raw
            .replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: "-", with: " ")
            .capitalized
    }

    private static func peopleSubtext(occupants: OccupantsResponse?) -> String? {
        guard let occupants else { return nil }
        let members = occupants.occupants.count
        let pending = occupants.pendingInvites.count
        let memberLabel = members == 1 ? "1 member" : "\(members) members"
        guard pending > 0 else { return memberLabel }
        let pendingLabel = pending == 1 ? "1 pending" : "\(pending) pending"
        return "\(memberLabel) · \(pendingLabel)"
    }

    // MARK: - Sample seam

    private static func sampleSubtexts(for frame: HomeSettingsSampleData.Frame) -> RowSubtexts {
        switch frame {
        case .populated:
            RowSubtexts(
                address: "14 Elm Park Lane",
                propertyDetails: "3 bed · 2 bath · Built 1998",
                photos: "Front porch · added Mar 2024",
                documents: "Lease, HOA, Tax",
                accessCodes: "2 active codes",
                trustedNeighbors: "3 approved",
                privacy: "Verified homes only",
                people: "4 members · 1 pending",
                guestPasses: "Active · expires in 12 days",
                notifications: "Push, email digest"
            )
        case .pending:
            RowSubtexts(
                address: "42 Magnolia Court",
                propertyDetails: "Not set",
                photos: "Add a photo",
                documents: "Available after verification",
                accessCodes: "Not set",
                trustedNeighbors: "Available after verification",
                privacy: "Available after verification",
                people: "Just you",
                guestPasses: "Available after verification",
                notifications: "Default"
            )
        }
    }
}

// MARK: - Group projection

extension HomeSettingsViewModel {
    private func groups() -> [GroupedListGroup] {
        [
            homeIdentityGroup(),
            accessGroup(),
            membersGroup(),
            notificationsGroup(),
            windDownGroup()
        ].filter { !$0.rows.isEmpty }
    }

    /// True when the viewer holds any of these permissions, or when their
    /// access couldn't be read (the server still decides every request).
    private func allows(_ permissions: String...) -> Bool {
        guard let viewerAccess else { return true }
        return permissions.contains { viewerAccess.can($0) }
    }

    private func homeIdentityGroup() -> GroupedListGroup {
        let addressControl: RowControl = .chipStatus(
            label: identity.addressChipLabel,
            tone: identity.addressChipTone,
            includesChevron: true
        )
        let rows: [GroupedListRow] = [
            GroupedListRow(id: "address", label: "Address", subtext: subtexts.address, control: addressControl),
            GroupedListRow(id: "propertyDetails", label: "Property details", subtext: subtexts.propertyDetails, control: .chevron)
        ] + (allows("docs.view")
            // Photos only points to the documents vault, so it needs docs.view too.
            ? [
                GroupedListRow(id: "photos", label: "Photos", subtext: subtexts.photos, control: .chevron),
                GroupedListRow(id: "documents", label: "Documents", subtext: subtexts.documents, control: .chevron)
            ]
            : [])
        return GroupedListGroup(id: "homeIdentity", overline: "Home identity", rows: rows)
    }

    private func accessGroup() -> GroupedListGroup {
        var rows: [GroupedListRow] = []
        if allows("access.view_codes", "access.view_wifi", "access.manage") {
            rows.append(GroupedListRow(id: "accessCodes", label: "Access codes", subtext: subtexts.accessCodes, control: .chevron))
        }
        // Both screens read routes gated on security.manage.
        if allows("security.manage") {
            rows.append(GroupedListRow(id: "privacy", label: "Privacy", subtext: subtexts.privacy, control: .chevron))
            rows.append(GroupedListRow(
                id: "ownershipSecurity",
                label: "Ownership & Security",
                subtext: allows("ownership.manage") ? "Discoverability and owner claims" : "Discoverability",
                control: .chevron
            ))
        }
        return GroupedListGroup(id: "access", overline: "Access", rows: rows)
    }

    private func membersGroup() -> GroupedListGroup {
        var rows: [GroupedListRow] = []
        if allows("members.view") {
            rows.append(GroupedListRow(id: "people", label: "People", subtext: subtexts.people, control: .chevron))
        }
        if showsGuestPasses {
            rows.append(GroupedListRow(id: "invite", label: "Invite someone", subtext: "To live here with you", control: .chevron))
            rows.append(GroupedListRow(id: "guestPasses", label: "Guest passes", subtext: subtexts.guestPasses, control: .chevron))
        }
        return GroupedListGroup(id: "members", overline: "Members", rows: rows)
    }

    private func notificationsGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "notifications",
            overline: "Notifications",
            rows: [
                GroupedListRow(id: "homeNotifications", label: "Home notifications", subtext: subtexts.notifications, control: .chevron)
            ]
        )
    }

    private func windDownGroup() -> GroupedListGroup {
        let row = switch frame {
        case .populated:
            GroupedListRow(id: "leaveHome", label: "Leave this home", control: .chevron, destructive: true)
        case .pending:
            GroupedListRow(id: "cancelClaim", label: "Cancel claim", control: .chevron, destructive: true)
        }
        return GroupedListGroup(id: "windDown", overline: "Wind down", rows: [row])
    }
}

private extension String {
    /// Trimmed value, or `nil` when empty — so blank server strings fall
    /// back to the next source instead of rendering an empty line.
    var nonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
