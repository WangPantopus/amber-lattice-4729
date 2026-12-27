//
//  GuestPassesListViewModel.swift
//  Pantopus
//
//  A13.6 — Guest-pass management for a home. RN parity target:
//  `src/app/homes/[id]/share.tsx:37-90,152-190` (Active / Past sections
//  with time-remaining and a revoke action).
//
//  Endpoints (verified against the tree):
//    - `GET    /api/homes/:id/guest-passes`         backend/routes/homeIam.js:783
//    - `DELETE /api/homes/:id/guest-passes/:passId` backend/routes/homeIam.js:860
//
//  The list is fetched with `include_revoked=true` so a pass the user just
//  revoked stays visible under "Past" (the handler otherwise filters
//  `revoked_at IS NULL` — homeIam.js:797-799). The GET enriches every row
//  with a computed `status` of `active | expired | revoked`.
//
//  Built on the shared `ListOfRows` archetype: two sections
//  ("Active passes" / "Past passes"), a home-tinted secondary-create FAB
//  that opens the Add Guest form, and a per-row revoke button that raises
//  a confirm through `pendingEvent`.
//
//  Mirrors Android `GuestPassesListViewModel.kt` row-for-row.
//

import Foundation
import Observation
import SwiftUI

/// Outbound event the host view reacts to (push / alert presentation).
public enum GuestPassesEvent: Sendable, Equatable {
    /// Open the Add Guest form (issue a new pass).
    case openAddGuest
    /// Ask the user to confirm revoking `passId` (labelled `label`).
    case confirmRevoke(passId: String, label: String)
}

/// Stable section ids — exposed so tests and the Android mirror agree.
public enum GuestPassesSection {
    public static let active = "guestPasses.active"
    public static let past = "guestPasses.past"
}

@Observable
@MainActor
public final class GuestPassesListViewModel: ListOfRowsDataSource {
    // MARK: - ListOfRows chrome

    public let title = "Guest passes"

    public var topBarAction: TopBarAction? {
        nil
    }

    public var tabs: [ListOfRowsTab] {
        []
    }

    /// No tab strip on this screen — the two buckets are sections.
    public var selectedTab = ""

    public var fab: FABAction? {
        FABAction(
            icon: .userPlus,
            accessibilityLabel: "Add guest",
            variant: .secondaryCreate,
            tint: .home
        ) { @Sendable [weak self] in
            Task { @MainActor in self?.pendingEvent = .openAddGuest }
        }
    }

    public private(set) var state: ListOfRowsState = .loading

    /// Event the host view reacts to. Set by the FAB / row handlers;
    /// cleared by the view after dispatching.
    public var pendingEvent: GuestPassesEvent?

    /// Transient toast (revoke failure / revoke success).
    public var toast: ToastMessage?

    // MARK: - Dependencies

    private let homeId: String
    private let api: APIClient
    private let now: @Sendable () -> Date

    private var passes: [GuestPassDTO] = []
    private var loadedOnce = false

    init(
        homeId: String,
        api: APIClient = .shared,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.homeId = homeId
        self.api = api
        self.now = now
    }

    // MARK: - ListOfRowsDataSource

    public func load() async {
        // The shell's error banner retries through `load()`, so a
        // previously-loaded-then-failed screen must still re-fetch.
        if loadedOnce, !isErrored { return }
        state = .loading
        await fetch()
    }

    private var isErrored: Bool {
        if case .error = state { return true }
        return false
    }

    public func refresh() async {
        await fetch()
    }

    /// Re-fetch when the screen comes back to the foreground after the
    /// Add Guest form popped, so a brand-new pass shows up immediately.
    public func refreshIfLoaded() async {
        guard loadedOnce else { return }
        await fetch()
    }

    public func loadMoreIfNeeded() async {
        // Backend doesn't paginate /guest-passes.
    }

    // MARK: - Fetch

    private func fetch() async {
        do {
            let response: GuestPassesResponse = try await api.request(
                HomesEndpoints.listGuestPasses(homeId: homeId, includeRevoked: true)
            )
            passes = response.passes
            loadedOnce = true
            applyState()
        } catch {
            state = .error(
                message: (error as? APIError)?.errorDescription
                    ?? "Couldn't load guest passes. Try again."
            )
        }
    }

    // MARK: - Mutations

    /// RN parity — `share.tsx:84-90`: revoke, then refetch so the row
    /// moves from Active to Past. The confirm has already fired.
    public func revoke(passId: String) async {
        do {
            let _: RevokeGuestPassResponse = try await api.request(
                HomesEndpoints.revokeGuestPass(homeId: homeId, passId: passId)
            )
        } catch {
            toast = ToastMessage(text: "Failed to revoke pass", kind: .error)
            return
        }
        toast = ToastMessage(text: "Pass revoked", kind: .success)
        await fetch()
    }

    // MARK: - Buckets

    /// RN parity — `share.tsx:47`: `status == 'active'` AND either no end
    /// stamp or an end stamp still in the future. A scheduled pass (its start
    /// is still ahead) stays here too, as on the web Share Center.
    var activePasses: [GuestPassDTO] {
        passes.filter { Self.isActive($0, now: now()) }
    }

    /// RN parity — `share.tsx:48,172`: everything else, capped at 10.
    var pastPasses: [GuestPassDTO] {
        Array(passes.filter { !Self.isActive($0, now: now()) }.prefix(10))
    }

    /// The pass open beside the list on a big screen.
    func pass(_ id: String) -> GuestPassDTO? {
        passes.first { $0.id == id }
    }

    /// The pass works or will: read from the rows shown, so the open pass changes when they do (it ran out), and from the
    /// pass itself while the list has none to show (it couldn't be read again).
    func isCurrent(_ pass: GuestPassDTO) -> Bool {
        guard case let .loaded(sections, _) = state else { return Self.isActive(pass, now: now()) }
        return sections.contains { $0.id == GuestPassesSection.active && $0.rows.contains { $0.id == pass.id } }
    }

    /// The link opens already: by the pass's start, as its row counts, not by the status of the last read.
    func hasStarted(_ pass: GuestPassDTO) -> Bool {
        guard let start = pass.startAt.flatMap(Self.parseISO) else { return pass.status != "scheduled" }
        return start <= now()
    }

    static func isActive(_ pass: GuestPassDTO, now: Date) -> Bool {
        // A scheduled link becomes usable at its start, so it stays current
        // and revocable instead of being filed under Past as "Expired".
        guard ["active", "scheduled"].contains(pass.status ?? "active") else { return false }
        guard let endAt = pass.endAt, let end = parseISO(endAt) else { return true }
        return end > now
    }

    // MARK: - State projection

    /// Follow the displayed active rows so a deadline that just elapsed still
    /// triggers projection. An error/loading state must never be replaced by a timer.
    var nextExpiry: Date? {
        guard case let .loaded(sections, _) = state,
              let active = sections.first(where: { $0.id == GuestPassesSection.active }) else { return nil }
        let ids = Set(active.rows.map(\.id))
        let current = now()
        // A scheduled row also re-projects when it starts ("Starts …" → time left).
        let deadlines = passes
            .filter { ids.contains($0.id) }
            .flatMap { pass in [pass.endAt, pass.startAt].compactMap { $0.flatMap(Self.parseISO) } }
        return deadlines.filter { $0 > current }.min()
    }

    func refreshExpiry() {
        guard case .loaded = state else { return }
        applyState()
    }

    private func applyState() {
        let active = activePasses
        let past = pastPasses
        guard !active.isEmpty || !past.isEmpty else {
            state = .empty(emptyContent())
            return
        }
        var sections: [RowSection] = []
        if !active.isEmpty {
            sections.append(
                RowSection(
                    id: GuestPassesSection.active,
                    header: "Active passes",
                    rows: active.map { activeRow(for: $0) },
                    count: active.count
                )
            )
        }
        if !past.isEmpty {
            sections.append(
                RowSection(
                    id: GuestPassesSection.past,
                    header: "Past passes",
                    rows: past.map { pastRow(for: $0) },
                    count: past.count
                )
            )
        }
        state = .loaded(sections: sections, hasMore: false)
    }

    private func emptyContent() -> ListOfRowsState.EmptyContent {
        ListOfRowsState.EmptyContent(
            icon: .keyRound,
            headline: "No guest passes",
            subcopy: "Issue a quick-share pass so a sitter, visitor, or contractor "
                + "can reach the wi-fi and entry details while they're around.",
            ctaTitle: "Add a guest"
        ) { @Sendable [weak self] in
            Task { @MainActor in self?.pendingEvent = .openAddGuest }
        }
    }

    // MARK: - Rows

    private func activeRow(for pass: GuestPassDTO) -> RowModel {
        let label = Self.displayLabel(pass)
        return RowModel(
            id: pass.id,
            title: label,
            subtitle: Self.kindLabel(pass.kind),
            template: .statusChip,
            leading: .typeIcon(
                .keyRound,
                background: Theme.Color.homeBg,
                foreground: Theme.Color.home
            ),
            trailing: .circularAction(
                icon: .xCircle,
                accessibilityLabel: "Revoke \(label)",
                background: Theme.Color.errorBg,
                foreground: Theme.Color.error
            ) { @Sendable [weak self] in
                Task { @MainActor in
                    self?.pendingEvent = .confirmRevoke(passId: pass.id, label: label)
                }
            },
            body: Self.activeBodyLabel(pass, now: now()),
            subtitleIcon: .userCheck,
            bodyIcon: .clock
        )
    }

    private func pastRow(for pass: GuestPassDTO) -> RowModel {
        RowModel(
            id: pass.id,
            title: Self.displayLabel(pass),
            subtitle: Self.kindLabel(pass.kind),
            template: .statusChip,
            leading: .typeIcon(
                .keyRound,
                background: Theme.Color.appSurfaceSunken,
                foreground: Theme.Color.appTextSecondary
            ),
            trailing: .statusChip(
                text: Self.pastStatusLabel(pass),
                variant: .neutral
            ),
            subtitleIcon: .userCheck,
            highlight: .muted
        )
    }

    // MARK: - Formatting (static — testable without the view layer)

    /// RN parity — `share.tsx:157`: `pass.label || 'Guest Pass'`.
    static func displayLabel(_ pass: GuestPassDTO) -> String {
        let trimmed = pass.label.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Guest Pass" : trimmed
    }

    /// Humanised `kind` — backend enum is
    /// `wifi_only | guest | airbnb | vendor` (homeIam.js:643-668).
    static func kindLabel(_ kind: String) -> String {
        switch kind {
        case "wifi_only": "Wi-Fi only"
        case "airbnb": "Airbnb / Custom"
        case "vendor": "Vendor / Service"
        case "guest": "Guest"
        default: kind.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    /// RN parity — `share.tsx:167`: "Revoked" for a revoked pass,
    /// "Expired" for everything else in the Past bucket, except a link the
    /// list reports as `reissue_required` ("Needs new link", as on the web).
    static func pastStatusLabel(_ pass: GuestPassDTO) -> String {
        if pass.status == "revoked" || pass.revokedAt != nil { return "Revoked" }
        if pass.status == "reissue_required" { return "Needs new link" }
        return "Expired"
    }

    /// A pass whose start is still ahead says when it starts (the web's
    /// "Starts …"); every other current pass shows its time left.
    static func activeBodyLabel(_ pass: GuestPassDTO, now: Date) -> String {
        if let startAt = pass.startAt, let start = parseISO(startAt), start > now {
            return "Starts \(start.formatted(.dateTime.month(.abbreviated).day().hour().minute()))"
        }
        return expiryLabel(endAt: pass.endAt, now: now)
    }

    /// `nil` end stamp renders "No expiry"; a past stamp renders
    /// "Expired"; otherwise the days, hours and minutes left, a started
    /// minute counted whole: a pass just made for two hours says two hours.
    static func expiryLabel(endAt: String?, now: Date) -> String {
        guard let endAt, let end = parseISO(endAt) else { return "No expiry" }
        let diff = end.timeIntervalSince(now)
        if diff < 0 { return "Expired" }
        let minutes = Int((diff / 60).rounded(.up))
        let hours = minutes / 60
        let parts = hours >= 24 ? [(hours / 24, "d"), (hours % 24, "h")] : [(hours, "h"), (minutes % 60, "m")]
        let said = parts.filter { $0.0 > 0 }.map { "\($0.0)\($0.1)" }.joined(separator: " ")
        return "\(said.isEmpty ? "1m" : said) remaining"
    }

    /// Backend stamps are Postgres `timestamptz` serialised by Supabase —
    /// sometimes with fractional seconds, sometimes without.
    static func parseISO(_ value: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFraction.date(from: value) { return date }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: value)
    }
}
