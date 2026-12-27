// Owner-side business team and roles roster. Members are sourced from
// businessIam, pending invites from businessSeats, and action gating from /me.

import Foundation
import Observation
import SwiftUI

// swiftlint:disable file_length

// MARK: - Projected view models

/// One member row in a role section.
public struct BusinessTeamMemberRow: Identifiable, Sendable, Equatable {
    public let id: String
    public let userId: String
    public let name: String
    public let email: String?
    public let role: BusinessRole
    public let avatarGradient: GradientPair
    /// The member's photo, as neighbors see it; their initials show without one.
    public var avatarURL: URL?
    public let joinedText: String?
    /// True when the viewer can change/remove this member (gated on
    /// `team.manage` and never true for the owner row).
    public let canManage: Bool
    /// The owner can hand the business to them.
    public var canBecomeOwner = false
}

/// One role group section (owner → viewer order).
public struct BusinessTeamSection: Identifiable, Sendable, Equatable {
    public let id: String
    public let role: BusinessRole
    public let rows: [BusinessTeamMemberRow]

    public var headerTitle: String {
        role.pluralLabel
    }
}

/// One pending seat-invite row.
public struct BusinessTeamPendingRow: Identifiable, Sendable, Equatable {
    public let id: String
    public let seatId: String
    public let name: String
    public let email: String?
    public let role: BusinessRole
    public let invitedText: String?
    public let canManage: Bool
}

/// Loaded payload for the Team screen.
public struct BusinessTeamContent: Sendable, Equatable {
    public let sections: [BusinessTeamSection]
    public let pending: [BusinessTeamPendingRow]
    public let canManage: Bool
    public let canInvite: Bool
}

/// Render state for the Team screen.
public enum BusinessTeamState: Sendable, Equatable {
    case loading
    case loaded(BusinessTeamContent)
    case empty(canInvite: Bool)
    case error(message: String)
}

// MARK: - View model

@Observable
@MainActor
public final class BusinessTeamViewModel {
    // MARK: Public state

    public private(set) var state: BusinessTeamState = .loading
    public var mutationError: String?
    public private(set) var isMutating = false

    /// Assignable role presets for the change-role picker. Populated by
    /// `load()`; empty until then.
    public private(set) var rolePresets: [BusinessRolePresetDTO] = []

    // MARK: Dependencies

    private let businessId: String
    private let api: APIClient
    private let now: @Sendable () -> Date
    private let calendar: Calendar
    private let timeZone: TimeZone

    // MARK: Raw state

    private(set) var access: BusinessTeamAccessDTO?
    private var members: [BusinessTeamMemberDTO] = []
    private var pendingSeats: [BusinessSeatDTO] = []
    private var loadedOnce = false
    /// Grows whenever what a teammate may do can have changed: the team was read again, or a role was sent. The same role
    /// again counts too: the server then clears what was switched by hand.
    private(set) var rightsRead = 0

    init(
        businessId: String,
        api: APIClient = .shared,
        now: @escaping @Sendable () -> Date = { Date() },
        calendar: Calendar = .current,
        timeZone: TimeZone = .current,
        seed: Seed? = nil
    ) {
        self.businessId = businessId
        self.api = api
        self.now = now
        self.calendar = calendar
        self.timeZone = timeZone
        if let seed {
            access = seed.access
            members = seed.members
            pendingSeats = seed.pendingSeats
            rolePresets = seed.presets
            loadedOnce = true
            applyState()
        }
    }

    /// Preview/test seed bundle so SwiftUI previews and unit tests can
    /// render the loaded state without a network round-trip.
    public struct Seed: Sendable {
        public let access: BusinessTeamAccessDTO
        public let members: [BusinessTeamMemberDTO]
        public let pendingSeats: [BusinessSeatDTO]
        public let presets: [BusinessRolePresetDTO]

        public init(
            access: BusinessTeamAccessDTO,
            members: [BusinessTeamMemberDTO],
            pendingSeats: [BusinessSeatDTO],
            presets: [BusinessRolePresetDTO]
        ) {
            self.access = access
            self.members = members
            self.pendingSeats = pendingSeats
            self.presets = presets
        }

        /// Owner-as-viewer fixture mirroring `BusinessTeamSampleData`.
        public static let sample = Seed(
            access: BusinessTeamSampleData.access,
            members: BusinessTeamSampleData.members,
            pendingSeats: BusinessTeamSampleData.pendingSeats,
            presets: BusinessTeamSampleData.presets
        )
    }

    // MARK: - Load

    public func load() async {
        if loadedOnce { return }
        state = .loading
        await fetch()
    }

    public func refresh() async {
        await fetch()
    }

    private func fetch() async {
        do {
            // Access gate first — a 403 here means the viewer can't see
            // the team at all.
            let access: BusinessTeamAccessDTO = try await api.request(
                BusinessTeamEndpoints.access(businessId: businessId)
            )
            self.access = access
            guard access.hasAccess else {
                state = .error(message: "You don't have access to this team.")
                return
            }

            let memberResponse: BusinessTeamMembersResponse = try await api.request(
                BusinessTeamEndpoints.members(businessId: businessId)
            )
            members = memberResponse.members

            // Pending seats + role presets are best-effort — the screen
            // still renders the roster if either is unavailable.
            pendingSeats = await (try? fetchPendingSeats()) ?? pendingSeats
            let presets = await (try? fetchPresets()) ?? []
            let actorRole = BusinessRole.parse(access.roleBase)
            rolePresets = presets.filter {
                access.isOwner == true || BusinessRole.parse($0.roleBase).rank < actorRole.rank
            }

            loadedOnce = true
            rightsRead += 1
            applyState()
        } catch {
            state = .error(
                message: (error as? APIError)?.errorDescription
                    ?? "Couldn't load your team. Try again."
            )
        }
    }

    private func fetchPendingSeats() async throws -> [BusinessSeatDTO] {
        let response: BusinessSeatsResponse = try await api.request(
            BusinessTeamEndpoints.seats(businessId: businessId)
        )
        return response.seats.filter {
            ($0.inviteStatus ?? "").lowercased() == "pending" && $0.isActive != false
        }
    }

    private func fetchPresets() async throws -> [BusinessRolePresetDTO] {
        let response: BusinessRolePresetsResponse = try await api.request(
            BusinessTeamEndpoints.rolePresets(businessId: businessId)
        )
        return response.presets.sorted { $0.sortOrder < $1.sortOrder }
    }

    // MARK: - Gating

    private var canManage: Bool {
        guard let access else { return false }
        return access.isOwner == true || access.permissions.contains("team.manage")
    }

    private var canInvite: Bool {
        guard let access else { return false }
        return access.isOwner == true || access.permissions.contains("team.invite")
    }

    // MARK: - Mutations

    /// Fold a freshly-created seat invite into the pending bucket so the
    /// user sees it without waiting for a refetch.
    public func handleInvited(_ seat: BusinessSeatDTO) {
        pendingSeats.removeAll { $0.id == seat.id }
        pendingSeats.insert(seat, at: 0)
        applyState()
    }

    /// Update the role only after the server accepts the change.
    public func changeRole(userId: String, preset: BusinessRolePresetDTO) async {
        let took = await mutate(
            BusinessTeamEndpoints.changeRole(
                businessId: businessId,
                userId: userId,
                request: BusinessChangeRoleRequest(presetKey: preset.key)
            ), failure: "Couldn't confirm the role change."
        )
        // Without an answer too: it may have gone through, or part of the way.
        rightsRead += 1
        guard took else { return }
        members = members.map { member in
            guard member.user?.id == userId else { return member }
            return BusinessTeamMemberDTO(
                id: member.id,
                roleBase: preset.roleBase,
                title: member.title,
                joinedAt: member.joinedAt,
                invitedAt: member.invitedAt,
                notes: member.notes,
                user: member.user
            )
        }
        applyState()
    }

    /// Remove a member only after the server confirms it.
    public func remove(userId: String) async {
        guard await mutate(
            BusinessTeamEndpoints.removeMember(businessId: businessId, userId: userId),
            failure: "Couldn't confirm member removal."
        ) else { return }
        members.removeAll { $0.user?.id == userId }
        applyState()
    }

    /// Withdraw an invitation only after the server confirms it.
    public func cancelInvite(seatId: String) async {
        guard await mutate(
            BusinessTeamEndpoints.cancelSeat(businessId: businessId, seatId: seatId),
            failure: "Couldn't confirm invite cancellation."
        ) else { return }
        pendingSeats.removeAll { $0.id == seatId }
        applyState()
    }

    private func mutate(_ endpoint: Endpoint, failure: String) async -> Bool {
        guard !isMutating else { return false }
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            let _: EmptyResponse = try await api.request(endpoint)
            return true
        } catch {
            mutationError = "\(failure) \((error as? APIError)?.errorDescription ?? "Please try again.") Refresh to check the latest state."
            return false
        }
    }

    // MARK: - State projection

    private func applyState() {
        let manage = canManage
        let invite = canInvite

        let sections = buildSections(canManage: manage)
        let pending = buildPending(canManage: manage)

        if sections.isEmpty, pending.isEmpty {
            state = .empty(canInvite: invite)
            return
        }
        state = .loaded(
            BusinessTeamContent(
                sections: sections,
                pending: pending,
                canManage: manage,
                canInvite: invite
            )
        )
    }

    private func buildSections(canManage: Bool) -> [BusinessTeamSection] {
        let grouped = Dictionary(grouping: members.filter { $0.user != nil }) {
            BusinessRole.parse($0.roleBase)
        }
        return grouped.keys
            .sorted { $0.rank > $1.rank }
            .compactMap { role -> BusinessTeamSection? in
                guard let bucket = grouped[role], !bucket.isEmpty else { return nil }
                let rows = bucket.map { row(forMember: $0, role: role, canManage: canManage) }
                return BusinessTeamSection(id: role.rawValue, role: role, rows: rows)
            }
    }

    private func buildPending(canManage: Bool) -> [BusinessTeamPendingRow] {
        pendingSeats.map { seat in
            let role = BusinessRole.parse(seat.roleBase)
            let name = seat.displayName?.nilIfBlank ?? seat.inviteEmail?.nilIfBlank ?? "Invited seat"
            return BusinessTeamPendingRow(
                id: seat.id,
                seatId: seat.id,
                name: name,
                email: seat.inviteEmail,
                role: role,
                invitedText: invitedText(for: seat),
                canManage: canManage && (
                    access?.isOwner == true || role.rank < BusinessRole.parse(access?.roleBase).rank
                )
            )
        }
    }

    private func row(
        forMember member: BusinessTeamMemberDTO,
        role: BusinessRole,
        canManage: Bool
    ) -> BusinessTeamMemberRow {
        let user = member.user
        let userId = user?.id ?? member.id
        let name = Self.displayName(for: member)
        return BusinessTeamMemberRow(
            id: userId,
            userId: userId,
            name: name,
            email: user?.email,
            role: role,
            avatarGradient: BusinessTeamAvatarTone.tone(for: userId).gradient,
            avatarURL: user?.profilePictureUrl.flatMap(URL.init(string:)),
            joinedText: joinedText(for: member),
            canManage: canManage && role != .owner && (
                access?.isOwner == true || role.rank < BusinessRole.parse(access?.roleBase).rank
            ),
            canBecomeOwner: access?.isOwner == true && role != .owner && user != nil
        )
    }

    // MARK: - Helpers (pure)

    static func displayName(for member: BusinessTeamMemberDTO) -> String {
        BusinessTeamProjection.displayName(for: member)
    }

    private func joinedText(for member: BusinessTeamMemberDTO) -> String? {
        let raw = member.joinedAt ?? member.invitedAt
        guard let relative = Self.formatRelativeTime(
            raw,
            now: now(),
            calendar: calendar,
            timeZone: timeZone
        ) else {
            return nil
        }
        return "Joined \(relative)"
    }

    private func invitedText(for seat: BusinessSeatDTO) -> String? {
        guard let relative = Self.formatRelativeTime(
            seat.createdAt,
            now: now(),
            calendar: calendar,
            timeZone: timeZone
        ) else {
            return nil
        }
        return "Invited \(relative)"
    }
}

// MARK: - Permissions (Manage permissions sheet)

public extension BusinessTeamViewModel {
    /// Fetch the effective permission set for one member.
    func memberPermissions(userId: String) async -> BusinessPermissionLoadResult {
        do {
            let response: BusinessMemberPermissionsResponse = try await api.request(
                BusinessTeamEndpoints.memberPermissions(businessId: businessId, userId: userId)
            )
            return .success(response.permissions)
        } catch {
            return .failure(
                BusinessPermissionsLoadError(
                    message: (error as? APIError)?.errorDescription ?? "Couldn't load permissions."
                )
            )
        }
    }

    /// Toggle one scoped permission for a member. Returns true on success.
    func togglePermission(userId: String, permission: String, allowed: Bool) async -> Bool {
        do {
            let _: EmptyResponse = try await api.request(
                BusinessTeamEndpoints.togglePermission(
                    businessId: businessId,
                    userId: userId,
                    request: BusinessTogglePermissionRequest(permission: permission, allowed: allowed)
                )
            )
            return true
        } catch {
            return false
        }
    }
}

extension BusinessTeamViewModel {
    /// The one on the team with this account.
    func member(_ userId: String) -> BusinessTeamMemberRow? {
        guard case let .loaded(content) = state else { return nil }
        return content.sections.lazy.flatMap(\.rows).first { $0.userId == userId }
    }

    /// A switch on a teammate's page beside the team. Someone else may be open by the time a save fails, so the team says
    /// it, by name.
    func togglePermission(of name: String, userId: String, permission: String, allowed: Bool) async -> Bool {
        let saved = await togglePermission(userId: userId, permission: permission, allowed: allowed)
        if !saved {
            mutationError = "Couldn't confirm the change for \(name). Their switches will show how it stands now. "
                + "Check them, then try again."
        }
        return saved
    }
}

// MARK: - Handing the business over

extension BusinessTeamViewModel {
    /// Hands the business to a teammate: they own it and the viewer stays as an admin. Returns whether it went
    /// through; only the server's answer changes the roster.
    func transferOwnership(to row: BusinessTeamMemberRow) async -> Bool {
        guard !isMutating else { return false }
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            _ = try await api.request(
                BusinessTeamEndpoints.transferOwnership(businessId: businessId, toUserId: row.userId),
                as: EmptyResponse.self
            )
        } catch {
            // The answer may have been lost after it went through: the team is read again either way.
            await fetch()
            mutationError = MoneyErrorBody.message(for: error, fallback: "Couldn't transfer ownership. Check who owns it now.")
            return false
        }
        await fetch()
        return true
    }
}

public struct BusinessPermissionsLoadError: Error, Sendable, Equatable {
    public let message: String
}

public typealias BusinessPermissionLoadResult = Result<[String], BusinessPermissionsLoadError>

private enum BusinessTeamProjection {
    static func displayName(for member: BusinessTeamMemberDTO) -> String {
        if let name = member.user?.name?.nilIfBlank { return name }
        if let handle = MadeUpUsername.handle(member.user?.username) { return handle }
        if let email = member.user?.email?.nilIfBlank { return email }
        return "Team member"
    }
}

private enum BusinessTeamDateFormatter {
    static func formatRelativeTime(
        _ raw: String?,
        now: Date,
        calendar: Calendar,
        timeZone: TimeZone
    ) -> String? {
        guard let date = parseDate(raw) else { return nil }
        let interval = now.timeIntervalSince(date)
        if interval < 60 { return "just now" }
        if interval < 3600 { return "\(Int(interval / 60))m ago" }
        if interval < 86400 { return "\(Int(interval / 3600))h ago" }
        var cal = calendar
        cal.timeZone = timeZone
        let startOfNow = cal.startOfDay(for: now)
        let startOfDate = cal.startOfDay(for: date)
        let dayDelta = cal.dateComponents([.day], from: startOfDate, to: startOfNow).day ?? 0
        if dayDelta == 1 { return "yesterday" }
        if dayDelta < 7 { return "\(dayDelta)d ago" }
        if dayDelta < 30 { return "\(dayDelta / 7)w ago" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }

    private static func parseDate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        let iso8601 = ISO8601DateFormatter()
        iso8601.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let iso8601NoFraction = ISO8601DateFormatter()
        iso8601NoFraction.formatOptions = [.withInternetDateTime]
        return iso8601.date(from: raw) ?? iso8601NoFraction.date(from: raw)
    }
}

private extension String {
    var nilIfBlank: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : self
    }
}

public extension BusinessTeamViewModel {
    static func formatRelativeTime(
        _ raw: String?,
        now: Date,
        calendar: Calendar,
        timeZone: TimeZone
    ) -> String? {
        BusinessTeamDateFormatter.formatRelativeTime(raw, now: now, calendar: calendar, timeZone: timeZone)
    }
}
