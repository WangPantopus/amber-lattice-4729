//
//  BlockedUsersViewModel.swift
//  Pantopus
//
//  P8 / T6.2c — Settings → Blocked users sub-route.
//  Backs the screen with `ListOfRowsDataSource`.
//
//  N04: this is the only surface that lifts a block, so it reads BOTH
//  existing personal block contracts, which remain separate tables with
//  separate scopes:
//    • `GET /api/users/blocked` (blocks.js:138) — the `UserBlock` rows
//      that Block-on-a-profile and Block-in-a-chat write, and the ones
//      `blockService.isBlocked` reads to deny direct messages. Lifted by
//      `DELETE /api/users/:userId/block` (blocks.js:101).
//    • `GET /api/privacy/blocks` (privacy.js:154) — the Identity
//      Firewall's scoped `UserProfileBlock` rows. Lifted by
//      `DELETE /api/privacy/blocks/:blockId` (privacy.js:251).
//  Before this the screen read only the second, so a block made from a
//  profile was invisible here and could never be undone in the app.
//
//  Unblock is optimistic: the row disappears immediately and re-appears
//  if its DELETE fails.
//

import Foundation
import Observation

@Observable
@MainActor
public final class BlockedUsersViewModel: ListOfRowsDataSource {
    public var title: String {
        "Blocked users"
    }

    public var topBarAction: TopBarAction? {
        nil
    }

    public var tabs: [ListOfRowsTab] {
        []
    }

    public var selectedTab: String = ""
    public var fab: FABAction? {
        nil
    }

    public private(set) var state: ListOfRowsState = .loading

    /// Confirms an unblock, or says it failed and the row is back.
    public var toast: ToastMessage?

    /// A14.4 MonoFooter — signed-in user's name · short ID, same
    /// pattern as the Settings index / Payments mono footers.
    public var monoFooter: String? {
        guard active, sessionScope.isCurrent, case let .signedIn(user) = auth.state else { return nil }
        let name = user.displayName ?? user.email
        return "\(name) · ID \(String(user.id.prefix(8)))"
    }

    private let api: APIClient
    private let auth: AuthManager
    private let moderation: FeedModerationStore
    private let sessionScope: HomeClaimSessionScope
    private var active = true
    private var request = 0
    private var snapshot = 0
    private var mutation = 0
    private var pending: String?
    private var complete = false
    private var entries: [BlockedEntry] = []
    /// People and businesses muted from a Pulse post (`GET /api/posts/mute`).
    /// Listed under the blocks because this is the one place to undo a mute.
    private var mutes: [MutedEntityDTO] = []

    /// One row's worth of "someone you blocked", flattened from the two
    /// separate existing block contracts the app can produce. They stay
    /// separate tables with separate scopes; this screen is the one place
    /// the owner sees and lifts both, so it has to know which DELETE
    /// addresses which row.
    private struct BlockedEntry {
        enum Origin {
            /// `UserBlock` — written by Block on a profile or in a chat.
            /// Lifted by `DELETE /api/users/:userId/block`.
            case personal(userId: String)
            /// `UserProfileBlock` — the Identity Firewall's scoped block.
            /// Lifted by `DELETE /api/privacy/blocks/:blockId`.
            case profile
        }

        let id: String
        let name: String
        let avatarURL: URL?
        let createdAt: String?
        /// Only `UserProfileBlock` carries a scope; personal blocks are
        /// account-wide, which renders the same as the existing `full` case.
        let scope: String?
        let origin: Origin
    }

    init(
        api: APIClient = .shared,
        auth: AuthManager = .shared,
        moderation: FeedModerationStore = .shared,
        sessionIdentity: (() -> String?)? = nil
    ) {
        self.api = api
        self.auth = auth
        self.moderation = moderation
        sessionScope = HomeClaimSessionScope(api: api, identity: sessionIdentity)
    }

    var sessionIsCurrent: Bool {
        sessionScope.isCurrent
    }

    func retire() {
        active = false
        request += 1
        mutation += 1
        pending = nil
        entries = []
        mutes = []
        complete = false
        state = .error(message: "Reopen blocked users to load your current list.")
    }

    private func current() -> Bool {
        guard active else { return false }
        guard sessionScope.isCurrent else {
            retire()
            return false
        }
        return !Task.isCancelled
    }

    public func load() async {
        guard sessionScope.isCurrent else {
            retire()
            return
        }
        active = true
        state = .loading
        await fetch()
    }

    public func refresh() async {
        await fetch()
    }

    public func loadMoreIfNeeded() async {}

    /// Reads both existing block lists. Sequential, not concurrent, so the
    /// request order stays deterministic for the sequenced test transport.
    ///
    /// Only one has to answer: a personal block must still be visible (and
    /// liftable) when the Identity Firewall list is unavailable, and vice
    /// versa. An incomplete empty result uses the existing error state.
    private func fetch() async {
        guard current() else { return }
        request += 1
        let loadRequest = request
        let personal = try? await api.request(BlocksEndpoints.blocked, as: UserBlocksResponse.self)
        guard current(), loadRequest == request else { return }
        let profile = try? await api.request(PrivacyEndpoints.blocks, as: PrivacyBlocksResponse.self)
        guard current(), loadRequest == request else { return }
        let muted = try? await api.request(FeedActionsEndpoints.mutedEntities(), as: MutedEntitiesResponse.self)
        guard current(), loadRequest == request else { return }
        snapshot += 1
        mutes = muted?.muted ?? []

        complete = personal != nil && profile != nil
        guard personal != nil || profile != nil else {
            state = .error(message: "Couldn't load your blocked list.")
            return
        }

        let personalEntries = (personal?.blocked ?? []).map { block in
            BlockedEntry(
                id: block.id,
                // A made-up username (user_…) is never shown as the name.
                name: block.name
                    ?? MadeUpUsername.handle(block.username)
                    ?? "Blocked user",
                avatarURL: block.profilePictureUrl.flatMap(URL.init(string:)),
                createdAt: block.createdAt,
                scope: nil,
                origin: .personal(userId: block.userId)
            )
        }
        let profileEntries = (profile?.blocks ?? []).map { block in
            BlockedEntry(
                id: block.id,
                name: block.blocked?.name
                    ?? MadeUpUsername.handle(block.blocked?.username)
                    ?? "Blocked user",
                avatarURL: block.blocked?.profilePictureUrl.flatMap(URL.init(string:)),
                createdAt: block.createdAt,
                scope: block.blockScope,
                origin: .profile
            )
        }

        // Each route already orders its own rows newest-first, and the
        // screen has always rendered them in the order the server sent.
        // Keep that: concatenate rather than re-sort, so the existing
        // privacy-only rendering is unchanged. Personal blocks lead
        // because they are the ones that gate direct messages.
        entries = personalEntries + profileEntries
        rebuild()
    }

    /// Optimistic unblock. Removes the row immediately; restores it on
    /// network failure (kept original index so the order doesn't shuffle).
    /// The request is chosen by the row's own contract — a personal block
    /// is lifted by user id, a profile block by block id.
    public func unblock(_ blockId: String) async {
        guard current(), pending == nil else { return }
        guard let index = entries.firstIndex(where: { $0.id == blockId }) else { return }
        let removed = entries.remove(at: index)
        pending = blockId
        mutation += 1
        let action = mutation
        request += 1
        let openingSnapshot = snapshot
        rebuild()
        do {
            switch removed.origin {
            case let .personal(userId):
                _ = try await api.request(BlocksEndpoints.unblock(userId: userId))
            case .profile:
                _ = try await api.request(PrivacyEndpoints.deleteBlock(blockId: blockId))
            }
            // Settings' block count and chats change (own edit, contract section 6).
            ScreenStore.shared.markStale(topics: [ScreenTopic.profileMe, ScreenTopic.chats, ScreenTopic.posts])
            ReinventedViewerPresenter.shared.authorChanged()
            guard current(), action == mutation else { return }
            pending = nil
            request += 1
            entries.removeAll { $0.id == blockId }
            rebuild()
            toast = ToastMessage(text: "\(removed.name) unblocked", kind: .success)
        } catch {
            guard current(), action == mutation else { return }
            pending = nil
            if openingSnapshot == snapshot {
                entries.insert(removed, at: min(index, entries.count))
            }
            rebuild()
            toast = ToastMessage(text: "Couldn't unblock \(removed.name). Try again.", kind: .error)
        }
    }

    private func rebuild() {
        let visible = entries.filter { $0.id != pending }
        let visibleMutes = mutes.filter { Self.mutedRowId($0.entityId) != pending }
        if visible.isEmpty, visibleMutes.isEmpty, !complete {
            state = .error(message: "Couldn't load your complete blocked list. Please retry.")
            return
        }
        guard !visible.isEmpty || !visibleMutes.isEmpty else {
            // A14.4 empty hero — neutral grey disc + user-minus glyph
            // (the design's `user-x`; `userMinus` is the in-inventory
            // person-with-negation glyph) + reassurance about silence.
            state = .empty(.init(
                icon: .userMinus,
                headline: "No one blocked",
                subcopy: "When you block someone, they'll appear here. "
                    + "They won't be notified, and you can unblock them anytime.",
                tint: Theme.Color.appSurfaceSunken,
                accent: Theme.Color.appTextSecondary
            ))
            return
        }
        let rows = visible.map { entry -> RowModel in
            let name = entry.name
            let avatarURL = entry.avatarURL
            let blockId = entry.id
            return RowModel(
                id: blockId,
                title: name,
                subtitle: Self.blockedSubtitle(createdAt: entry.createdAt, scope: entry.scope),
                template: .avatarKebab,
                leading: .avatarWithBadge(
                    name: name,
                    imageURL: avatarURL,
                    background: .solid(Theme.Color.appSurfaceSunken),
                    size: .small,
                    verified: false
                ),
                trailing: .pillButton(label: "Unblock", tone: .neutral) { [weak self] in
                    Task { @MainActor in await self?.unblock(blockId) }
                }
            ) {}
        }
        var sections: [RowSection] = []
        if !visible.isEmpty {
            sections.append(RowSection(
                id: "blocked",
                header: "Blocked · \(visible.count)",
                footer: (complete ? "" : "We couldn't load the complete list. Pull to refresh. ")
                    // Launch cut #4 (Open gigs): no bidding to block.
                    + (LaunchFeatures.openGigs
                        ? "Blocked people can't message you, see your profile, or bid on your tasks. "
                        : "Blocked people can't message you or see your profile. ")
                    + "Unblocking doesn't notify them.",
                rows: rows,
                style: .card
            ))
        }
        if !visibleMutes.isEmpty {
            sections.append(RowSection(
                id: "muted",
                header: "Muted · \(visibleMutes.count)",
                footer: "Their posts are hidden from your Pulse. They aren't told when you mute or unmute them.",
                rows: visibleMutes.map(mutedRow),
                style: .card
            ))
        }
        state = .loaded(sections: sections, hasMore: false)
    }

    /// `Blocked <date> · <context>` — the design's source-context line.
    /// `created_at` drives the date; `block_scope` drives the context
    /// suffix (the backend has no origin-surface column, so the scope the
    /// block was created with is the "source" context we can surface).
    private static func blockedSubtitle(createdAt: String?, scope: String?) -> String? {
        guard let date = formattedBlockedDate(createdAt) else {
            // No parseable date — fall back to the scope label alone.
            return scopeLabel(scope)
        }
        if let context = scopeContext(scope) {
            return "Blocked \(date) · \(context)"
        }
        return "Blocked \(date)"
    }

    /// Context suffix from `block_scope`. `full` / `nil` carry no suffix
    /// (the block is account-wide); the scoped variants name where it
    /// applies.
    private static func scopeContext(_ scope: String?) -> String? {
        switch scope {
        case "search_only": "Search only"
        case "business_context": "Business contexts"
        case "full", nil: nil
        default: scope?.capitalized
        }
    }

    /// Standalone scope label — used only when there's no parseable date.
    private static func scopeLabel(_ scope: String?) -> String? {
        switch scope {
        case "search_only": "Hidden from search"
        case "business_context": "Blocked in business contexts"
        case "full", nil: "Blocked"
        default: scope?.capitalized
        }
    }

    private static let isoParser: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    /// UTC-pinned so the rendered day matches the stored calendar date
    /// (and stays deterministic across CI time zones).
    private static let blockedDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "MMM d, yyyy"
        return formatter
    }()

    private static func formattedBlockedDate(_ iso: String?) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        if let date = isoParser.date(from: iso) {
            return blockedDateFormatter.string(from: date)
        }
        // Date-only fallback ("yyyy-MM-dd").
        let dateOnly = DateFormatter()
        dateOnly.locale = Locale(identifier: "en_US_POSIX")
        dateOnly.timeZone = TimeZone(secondsFromGMT: 0)
        dateOnly.dateFormat = "yyyy-MM-dd"
        if let date = dateOnly.date(from: String(iso.prefix(10))) {
            return blockedDateFormatter.string(from: date)
        }
        return nil
    }
}

// MARK: - Muted (the one place to undo a Pulse mute)

extension BlockedUsersViewModel {
    /// Optimistic unmute, the same shape as `unblock`: the row goes at once
    /// and comes back if `DELETE /api/posts/mute` fails.
    public func unmute(_ entityId: String) async {
        let rowId = Self.mutedRowId(entityId)
        guard current(), pending == nil else { return }
        guard let index = mutes.firstIndex(where: { $0.entityId == entityId }) else { return }
        let removed = mutes.remove(at: index)
        pending = rowId
        mutation += 1
        let action = mutation
        request += 1
        let openingSnapshot = snapshot
        rebuild()
        do {
            let entityType = FeedMuteEntityType(rawValue: removed.entityType) ?? .user
            _ = try await api.request(FeedActionsEndpoints.unmute(entityType: entityType, entityId: entityId))
            guard current(), action == mutation else { return }
            moderation.removeMute(entityType: entityType, entityId: entityId)
            PulsePostsRefresh.notifyPostsDidChange()
            pending = nil
            request += 1
            rebuild()
            toast = ToastMessage(text: "\(removed.name) unmuted", kind: .success)
        } catch {
            guard current(), action == mutation else { return }
            pending = nil
            if openingSnapshot == snapshot {
                mutes.insert(removed, at: min(index, mutes.count))
            }
            rebuild()
            toast = ToastMessage(text: "Couldn't unmute \(removed.name). Try again.", kind: .error)
        }
    }

    private static func mutedRowId(_ entityId: String) -> String {
        "muted-\(entityId)"
    }

    private func mutedRow(_ mute: MutedEntityDTO) -> RowModel {
        let entityId = mute.entityId
        return RowModel(
            id: Self.mutedRowId(entityId),
            title: mute.name,
            subtitle: MadeUpUsername.handle(mute.username),
            template: .avatarKebab,
            leading: .avatarWithBadge(
                name: mute.name,
                imageURL: mute.avatarUrl.flatMap(URL.init(string:)),
                background: .solid(Theme.Color.appSurfaceSunken),
                size: .small,
                verified: false
            ),
            trailing: .pillButton(label: "Unmute", tone: .neutral) { [weak self] in
                Task { @MainActor in await self?.unmute(entityId) }
            }
        ) {}
    }
}
