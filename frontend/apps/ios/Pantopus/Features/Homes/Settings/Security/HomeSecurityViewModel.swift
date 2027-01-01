//
//  HomeSecurityViewModel.swift
//  Pantopus
//
//  P5.1 / A14.2 — Per-home Security. Nine toggles are stored per Home, but
//  only address precision changes anything (the server drops the unit
//  number from Place), so it is the only one offered, and its helper line
//  says what it does. The other eight are read by nothing on the server or
//  any client; they're hidden and their stored values are left as they are.
//
//  Two seed frames (previews and tests):
//    `.balanced`  — 5 of 9 toggles on
//    `.strict`    — all 9 on
//
//  P3F wiring: `load()` reads the persisted toggle set from
//  `GET /api/homes/:id/privacy`; each flip optimistically updates and
//  PATCHes the single key, rolling back on failure. The `variant` seed is
//  available only through the explicit preview factory.
//

import Foundation
import Observation

@Observable
@MainActor
public final class HomeSecurityViewModel: GroupedListDataSource {
    public var title: String {
        "Privacy"
    }

    /// No footer: it used to show a sample address ("14 Elm Park Lane") and a
    /// made-up "Last audit 2h ago" for every Home.
    public var footerCaption: String? {
        nil
    }

    public private(set) var state: GroupedListState = .loading

    /// Access control is the page's only group (`groups()`).
    public let loadsOneGroup = true

    public let homeId: String
    /// Snapshot of every toggle's current value. Indexed by row id
    /// so the projection + helper logic stay in lockstep.
    public private(set) var toggles: [String: Bool]

    private let api: APIClient
    private var isPreview = false
    private var saveError: String?
    private var isSaving = false

    /// Source variant for explicit previews and projection fixtures.
    public enum Variant: Sendable, Hashable { case balanced, strict }

    public convenience init(
        homeId: String,
        variant: Variant = .balanced
    ) {
        self.init(
            homeId: homeId,
            api: .shared,
            variant: variant
        )
    }

    init(
        homeId: String,
        api: APIClient,
        variant: Variant = .balanced
    ) {
        self.homeId = homeId
        self.api = api
        toggles = Self.seedToggles(for: variant)
    }

    /// Explicit preview seam; live callers always require a successful read.
    static func preview(variant: Variant) -> HomeSecurityViewModel {
        let model = HomeSecurityViewModel(homeId: "preview-home", variant: variant)
        model.isPreview = true
        model.state = .loaded(model.groups())
        return model
    }

    // MARK: - GroupedListDataSource

    public func load() async {
        guard !isPreview else { return }
        saveError = nil
        state = .loading
        do {
            let response: HomePrivacyResponse = try await api.request(
                HomePrivacyEndpoints.get(homeId: homeId)
            )
            toggles = response.privacy.toggles
            state = .loaded(groups())
        } catch {
            state = .error(
                message: (error as? APIError)?.errorDescription
                    ?? "We couldn't load this home's privacy settings. Check your connection and try again."
            )
        }
    }

    public func tapRow(_: String) async {}
    public func selectRadio(_: String) async {}
    public func setSlider(_: String, index _: Int) async {}

    public func toggleRow(_ rowId: String, isOn: Bool) async {
        guard case .loaded = state, !isSaving, let previous = toggles[rowId] else { return }
        saveError = nil
        // Optimistic flip.
        toggles[rowId] = isOn
        isSaving = !isPreview
        state = .loaded(groups())
        guard !isPreview else { return }
        defer {
            isSaving = false
            state = .loaded(groups())
        }
        do {
            _ = try await api.request(
                HomePrivacyEndpoints.update(
                    homeId: homeId,
                    request: UpdateHomePrivacyRequest(toggles: [rowId: isOn])
                )
            )
        } catch {
            // Roll back the single key on failure.
            toggles[rowId] = previous
            let reason = (error as? APIError)?.errorDescription ?? "Please try again."
            saveError = "Your change wasn't saved. \(reason)"
        }
    }

    // MARK: - Group projection

    /// Only the control something enforces is offered: address precision.
    private func groups() -> [GroupedListGroup] {
        [accessControlGroup()]
    }

    private func accessControlGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "accessControl",
            overline: "Access control",
            helper: saveError ?? Self.helperForAccessControl(toggles: toggles),
            rows: [
                toggleRow(id: Toggles.addressPrecision, label: "Address precision", sub: "Street only · hide unit number")
            ]
        )
    }

    private func toggleRow(id: String, label: String, sub: String) -> GroupedListRow {
        GroupedListRow(
            id: id,
            label: label,
            subtext: sub,
            control: .toggle(isOn: toggles[id] ?? false),
            toggleEnabled: !isSaving
        )
    }

    // MARK: - Helper-line copy (parity contract — mirrored in Android)

    static func helperForAccessControl(toggles: [String: Bool]) -> String {
        (toggles[Toggles.addressPrecision] ?? false)
            ? "Place shows this Home's street without the unit number."
            : "Place shows this Home's full street address, including the unit number."
    }

    // MARK: - Seed data

    public enum Toggles {
        public static let guestApproval = "guestApproval"
        public static let memberNameVisibility = "memberNameVisibility"
        public static let addressPrecision = "addressPrecision"
        public static let activityVisibility = "activityVisibility"
        public static let mapOptOut = "mapOptOut"
        public static let notificationPreviews = "notificationPreviews"
        public static let docLock = "docLock"
        public static let photoBlur = "photoBlur"
        public static let vaultAutoLock = "vaultAutoLock"
    }

    public static func seedToggles(for variant: Variant) -> [String: Bool] {
        switch variant {
        case .balanced:
            // 5 of 9 on — matches the audit's "balanced setup" frame.
            [
                Toggles.guestApproval: true,
                Toggles.memberNameVisibility: true,
                Toggles.addressPrecision: false,
                Toggles.activityVisibility: true,
                Toggles.mapOptOut: false,
                Toggles.notificationPreviews: true,
                Toggles.docLock: true,
                Toggles.photoBlur: false,
                Toggles.vaultAutoLock: false
            ]
        case .strict:
            // All 9 on — matches the audit's "strict lockdown" frame.
            Dictionary(uniqueKeysWithValues: [
                Toggles.guestApproval,
                Toggles.memberNameVisibility,
                Toggles.addressPrecision,
                Toggles.activityVisibility,
                Toggles.mapOptOut,
                Toggles.notificationPreviews,
                Toggles.docLock,
                Toggles.photoBlur,
                Toggles.vaultAutoLock
            ].map { ($0, true) })
        }
    }
}
