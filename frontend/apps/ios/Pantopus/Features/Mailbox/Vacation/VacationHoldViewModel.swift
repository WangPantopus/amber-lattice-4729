//
//  VacationHoldViewModel.swift
//  Pantopus
//
//  A14.8 — Vacation Hold view-model. Drives both the `scheduling`
//  (compose a hold) and `active` (in-flight hold) variants from a
//  single mode enum, wired to the live Phase-3 routes:
//
//    · `GET  /api/mailbox/v2/p3/vacation/status`  → `load()`
//    · `POST /api/mailbox/v2/p3/vacation/start`   → Save
//    · `POST /api/mailbox/v2/p3/vacation/cancel`  → End hold early
//
//  Mirrors Android `ui/screens/mailbox/vacation/VacationHoldViewModel.kt`
//  (same repository calls, same mode machine, same error handling).
//
//  The production seam is `init(api:…)`. `init(seed:…)` is the preview /
//  test seam: it holds no API client, so `load()` / `tapTrailingAction()`
//  keep the deterministic local behaviour the existing unit + snapshot
//  tests assert (mirrors Android's `internal constructor(seed)`).
//

// swiftlint:disable type_body_length

import Foundation
import Observation
import SwiftUI

/// Initial seed for the preview / test seam. Production callers use
/// `init(api:…)`, whose `load()` resolves the real mode from
/// `/vacation/status`.
public enum VacationHoldSeed: Sendable, Hashable {
    case scheduling
    case active
}

@Observable
@MainActor
public final class VacationHoldViewModel {
    public private(set) var mode: VacationHoldMode
    /// Save / End-hold mutation in-flight; the top bar + destructive row
    /// disable while it runs.
    public private(set) var mutationInFlight: Bool = false
    /// Transient banner; the view clears it after display.
    public var toast: String?
    /// The server refused the dates ("Choose a day from today on…"): shown
    /// under them until they change.
    public private(set) var dateError: String?
    public private(set) var isLoading = false
    public private(set) var loadError: String?
    /// The From / To row whose date picker is open, and "End the hold?": kept here, for the Mail tab draws this page anew
    /// when the Duo is turned or folded.
    var pickingDate: VacationDateField?
    var showsEndHoldConfirm = false
    private var didLoad = false
    /// The homes the dates can be for, the chosen one, and whether "Going away?" asked for them (`VacationHoldHome.swift`).
    var homes: [MyHome] = []
    var chosenHomeId: String?
    var isForAway = false

    /// `nil` in the preview / test seam — that path flips `mode` locally.
    let api: APIClient?

    private let onBack: @MainActor () -> Void
    private let onEditForwarding: @MainActor () -> Void
    private let onEditEmergency: @MainActor () -> Void
    private let onPickFromDate: @MainActor () -> Void
    private let onPickToDate: @MainActor () -> Void

    /// Id of the live hold (from `/vacation/status` or `/vacation/start`)
    /// — needed to cancel.
    private var activeHoldId: String?
    /// Wire row backing the active hold, so Edit can seed the composer
    /// from it rather than from a stale default.
    private(set) var activeHoldDTO: VacationHoldDTO?
    /// The existing record to update atomically when saving an edit.
    private var editingHoldId: String?

    /// Production seam. `APIClient` is internal, so this initialiser is
    /// internal too (see `MembersListViewModel.swift:204`).
    init(
        api: APIClient = .shared,
        onBack: @escaping @MainActor () -> Void = {},
        onEditForwarding: @escaping @MainActor () -> Void = {},
        onEditEmergency: @escaping @MainActor () -> Void = {},
        onPickFromDate: @escaping @MainActor () -> Void = {},
        onPickToDate: @escaping @MainActor () -> Void = {}
    ) {
        self.api = api
        isLoading = true
        mode = .scheduling(VacationScheduleDraft.liveDefault())
        self.onBack = onBack
        self.onEditForwarding = onEditForwarding
        self.onEditEmergency = onEditEmergency
        self.onPickFromDate = onPickFromDate
        self.onPickToDate = onPickToDate
    }

    /// Preview / test seam — no network. `seed` is deliberately
    /// non-defaulted so `VacationHoldViewModel { pop() }` unambiguously
    /// resolves to the production initialiser.
    public init(
        seed: VacationHoldSeed,
        onBack: @escaping @MainActor () -> Void = {},
        onEditForwarding: @escaping @MainActor () -> Void = {},
        onEditEmergency: @escaping @MainActor () -> Void = {},
        onPickFromDate: @escaping @MainActor () -> Void = {},
        onPickToDate: @escaping @MainActor () -> Void = {}
    ) {
        api = nil
        switch seed {
        case .scheduling:
            mode = .scheduling(VacationHoldSampleData.schedulingDraft)
        case .active:
            mode = .active(VacationHoldSampleData.activeHold)
        }
        self.onBack = onBack
        self.onEditForwarding = onEditForwarding
        self.onEditEmergency = onEditEmergency
        self.onPickFromDate = onPickFromDate
        self.onPickToDate = onPickToDate
    }

    // MARK: - Lifecycle

    /// The page's first read. Drawn anew by a turn or a fold it keeps the dates picked so far.
    func loadIfNeeded() async {
        guard !didLoad else { return }
        await load()
    }

    /// Load current or scheduled dates; a failed read blocks mutations until retry.
    public func load() async {
        guard let api else { return }
        isLoading = true
        loadError = nil
        do {
            let response: VacationStatusResponse = try await api.request(
                MailboxP3Endpoints.vacationStatus()
            )
            if let active = response.active ?? response.upcoming {
                activeHoldId = active.id
                activeHoldDTO = active
                editingHoldId = nil
                mode = .active(Self.activeHold(from: active, heldCount: response.heldCount))
            } else {
                activeHoldId = nil
                activeHoldDTO = nil
                editingHoldId = nil
                mode = .scheduling(VacationScheduleDraft.liveDefault())
            }
            didLoad = true
        } catch {
            // The page was drawn anew meanwhile: that one reads.
            if Task.isCancelled { return }
            loadError = (error as? APIError)?.errorDescription ?? "Couldn't load your travel dates."
        }
        isLoading = false
    }

    public func refresh() async {
        await load()
    }

    // MARK: - Trailing-action labels

    /// Top-bar trailing label. `Save` in scheduling, `Edit` in active
    /// (ending the hold moved to the destructive bottom row).
    public var trailingActionLabel: String {
        switch mode {
        case .scheduling: "Save"
        case .active: "Edit"
        }
    }

    /// Scheduling mode disables Save when the draft is invalid. Active
    /// mode always renders the Edit button enabled so the user can
    /// adjust the hold at any time.
    public var trailingActionEnabled: Bool {
        guard !mutationInFlight, !isLoading, loadError == nil else { return false }
        switch mode {
        case let .scheduling(draft): return draft.isValid
        case .active: return true
        }
    }

    /// `primary600` in scheduling for the Save CTA; muted fg3 tone in
    /// the active variant for Edit, per the JSX active frame.
    public var trailingActionTint: Color {
        switch mode {
        case .scheduling: trailingActionEnabled ? Theme.Color.primary600 : Theme.Color.appTextMuted
        case .active: Theme.Color.appTextSecondary
        }
    }

    // MARK: - View intents

    public func tapBack() {
        onBack()
    }

    public func tapTrailingAction() async {
        guard trailingActionEnabled else { return }
        guard api != nil else {
            // Preview / test seam — flip locally so QA + snapshots still
            // validate the "Save flips chrome" / "Edit returns to form"
            // handoff.
            switch mode {
            case .scheduling: mode = .active(VacationHoldSampleData.activeHold)
            case .active: mode = .scheduling(VacationHoldSampleData.schedulingDraft)
            }
            return
        }
        switch mode {
        case let .scheduling(draft):
            await startHold(draft)
        case .active:
            // Edit returns to the scheduling form (the only edit state the
            // screen has today), seeded from the *live* hold — dropping
            // back to a blank default would silently rewrite the user's
            // real dates. Ending the hold is `endHoldEarly`.
            editingHoldId = activeHoldId
            mode = .scheduling(Self.draftForEdit(activeHoldDTO))
        }
    }

    /// A14.8 — destructive "End hold early" row at the bottom of the
    /// active body. Cancels the live hold (or flips locally in preview).
    public func endHoldEarly() async {
        guard case .active = mode else { return }
        guard api != nil else {
            mode = .scheduling(VacationHoldSampleData.schedulingDraft)
            return
        }
        await cancelHold()
    }

    public func tapFromDate() {
        onPickFromDate()
    }

    public func tapToDate() {
        onPickToDate()
    }

    public func tapForwarding() {
        onEditForwarding()
    }

    public func tapEmergency() {
        onEditEmergency()
    }

    /// Toggle a scope row in the scheduling variant. Locked rows are
    /// ignored (civic notices stay locked on `.always-on`).
    public func toggleScope(_ kind: VacationHoldScope.Kind, isOn: Bool) {
        guard case var .scheduling(draft) = mode else { return }
        draft.scopes = draft.scopes.map { scope in
            guard scope.kind == kind, !scope.isLocked else { return scope }
            return VacationHoldScope(
                kind: scope.kind,
                label: scope.label,
                sub: scope.sub,
                isOn: isOn,
                isLocked: scope.isLocked
            )
        }
        mode = .scheduling(draft)
    }

    /// Toggle forwarding on/off.
    public func toggleForwarding(_ isOn: Bool) {
        guard case var .scheduling(draft) = mode else { return }
        draft.forwardingEnabled = isOn
        mode = .scheduling(draft)
    }

    /// Replace the `fromDate` (callable from a date-picker sheet host).
    /// Clamps `toDate` so the span stays at least 1 day.
    public func setFromDate(_ newValue: Date) {
        guard case var .scheduling(draft) = mode else { return }
        dateError = nil
        draft.fromDate = newValue
        if draft.toDate < newValue {
            draft.toDate = newValue
        }
        mode = .scheduling(draft)
    }

    /// Replace the `toDate`. Clamps to `fromDate` if a user picks a date
    /// earlier than the start.
    public func setToDate(_ newValue: Date) {
        guard case var .scheduling(draft) = mode else { return }
        dateError = nil
        draft.toDate = max(newValue, draft.fromDate)
        mode = .scheduling(draft)
    }

    // MARK: - Network mutations

    private func startHold(_ draft: VacationScheduleDraft) async {
        guard let api, !mutationInFlight else { return }
        mutationInFlight = true
        defer { mutationInFlight = false }

        let homeId: String?
        if editingHoldId != nil {
            homeId = activeHoldDTO?.homeId
            if homeId == nil { toast = "Reload your travel dates before editing." }
        } else {
            homeId = await resolveHomeId()
        }
        guard let homeId else { return }

        let request = StartVacationRequest(
            homeId: homeId,
            startDate: Self.isoDay(draft.fromDate),
            endDate: Self.isoDay(draft.toDate),
            holdAction: activeHoldDTO?.holdAction ?? "hold_in_vault",
            packageAction: activeHoldDTO?.packageAction ?? "hold_at_carrier",
            autoNeighborRequest: activeHoldDTO?.autoNeighborRequest ?? false,
            holdId: editingHoldId
        )
        do {
            let response: StartVacationResponse = try await api.request(
                MailboxP3Endpoints.startVacation(request)
            )
            activeHoldId = response.hold.id
            activeHoldDTO = response.hold
            mode = .active(Self.activeHold(from: response.hold, heldCount: response.heldCount))
            editingHoldId = nil
            dateError = nil
            toast = "Your mail hold is saved."
        } catch {
            // Keep the composer; the CTA can be retried.
            let message = (error as? APIError)?.errorDescription ?? "Couldn't save your travel dates."
            switch error as? APIError {
            case .clientError(status: 409, message: _): loadError = message
            case .clientError(status: 400, message: _): dateError = message
            default: toast = message
            }
        }
    }

    private func cancelHold() async {
        guard let api, let holdId = activeHoldId, !mutationInFlight else { return }
        mutationInFlight = true
        defer { mutationInFlight = false }
        do {
            let _: CancelVacationResponse = try await api.request(
                MailboxP3Endpoints.cancelVacation(holdId: holdId)
            )
            activeHoldId = nil
            activeHoldDTO = nil
            editingHoldId = nil
            mode = .scheduling(VacationScheduleDraft.liveDefault())
            toast = "Your hold has ended."
            await load()
        } catch {
            // Keep the active hold visible.
            toast = (error as? APIError)?.errorDescription ?? "Couldn't end your hold."
        }
    }

    /// The home on the page; read now if it couldn't be before. Which of two it is has to have been on the page first.
    private func resolveHomeId() async -> String? {
        if let home = homeOfNewDates { return home.id }
        guard let api else { return nil }
        do {
            let response: MyHomesResponse = try await api.request(HomesEndpoints.myHomes())
            keepHomes(response)
            guard let home = homes.first else {
                toast = "Add a home before saving travel dates."
                return nil
            }
            guard !choosesHome else {
                toast = "Check which home these days are for, then save."
                return nil
            }
            return home.id
        } catch {
            toast = (error as? APIError)?.errorDescription ?? "Couldn't load your home. Try saving again."
            return nil
        }
    }

    // MARK: - Projection

    /// Backend `hold_action` value for "forward urgent mail to the household".
    private static let forwardToHousehold = "forward_to_household"

    /// Seed the composer from the live hold. The rich scope / forwarding /
    /// emergency fields have no backend source, so they keep the live
    /// defaults; the dates and the forwarding switch come from the wire row.
    static func draftForEdit(_ hold: VacationHoldDTO?) -> VacationScheduleDraft {
        var base = VacationScheduleDraft.liveDefault()
        guard let hold else { return base }
        if let from = parseDay(hold.startDate) {
            base.fromDate = from
            base.toDate = max(base.toDate, from)
        }
        if let to = parseDay(hold.endDate) {
            base.toDate = max(to, base.fromDate)
        }
        base.forwardingEnabled = hold.holdAction == forwardToHousehold
        return base
    }

    /// Project a wire `VacationHold` into the Active-variant content. The
    /// backend row is sparse (a single held-item count, no per-type ledger
    /// / emergency contact), so those slots stay minimal — real holds
    /// render simpler than the design fixture, which is expected.
    static func activeHold(
        from hold: VacationHoldDTO,
        heldCount: Int? = nil,
        today: Date = Date()
    ) -> VacationActiveHold {
        let end = parseDay(hold.endDate)
        let start = parseDay(hold.startDate)
        let daysLeft = end.map { max(0, Self.dayCount(from: today, to: $0)) } ?? 0
        let untilLabel = end.map(shortDayLabel(_:)) ?? (hold.endDate ?? "")
        let statusLabel = hold.status == "scheduled" ? "Scheduled" : (hold.status == "completed" ? "Completed" : "Current")
        let fromLabel = start.map(shortDayLabel(_:)) ?? (hold.startDate ?? "")
        return VacationActiveHold(
            daysLeft: daysLeft,
            untilLabel: untilLabel,
            resumeBlurb: resumeLine(end: end, held: heldCount ?? hold.itemsHeldCount ?? 0),
            stats: [],
            heldItems: [],
            forwarding: nil,
            emergency: nil,
            activeSinceLabel: "\(fromLabel) – \(untilLabel)",
            statusLabel: statusLabel
        )
    }

    /// "Ordinary mail waits until you're back; special deliveries still come.
    /// Your mail comes back Mon, Nov 30 at 7 a.m. · 4 pieces held."
    static func resumeLine(end: Date?, held: Int) -> String {
        var line = "Ordinary mail waits until you're back; special deliveries still come."
        if let end {
            line += " Your mail comes back \(VacationHoldFormatter.weekdayShort(end)) at 7 a.m."
        }
        line += held == 1 ? " · 1 piece held." : " · \(held) pieces held."
        return line
    }

    // MARK: - Date helpers

    /// UTC gregorian calendar — matches `VacationScheduleDraft.spanDays`
    /// so a draft round-trips through the wire without drifting a day.
    private static var dayCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }

    /// `2026-06-09` (or the day part of a full ISO timestamp) → `Date`.
    static func parseDay(_ value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        let day = value.split(separator: "T").first.map(String.init) ?? value
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var comps = DateComponents()
        comps.year = parts[0]
        comps.month = parts[1]
        comps.day = parts[2]
        return dayCalendar.date(from: comps)
    }

    /// `Date` → `yyyy-MM-dd`, the shape `startVacationSchema` expects.
    static func isoDay(_ date: Date) -> String {
        let comps = dayCalendar.dateComponents([.year, .month, .day], from: date)
        return String(
            format: "%04d-%02d-%02d",
            comps.year ?? 0,
            comps.month ?? 0,
            comps.day ?? 0
        )
    }

    private static func shortDayLabel(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC") ?? .current
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }

    private static func dayCount(from: Date, to: Date) -> Int {
        let calendar = dayCalendar
        let start = calendar.startOfDay(for: from)
        let end = calendar.startOfDay(for: to)
        return calendar.dateComponents([.day], from: start, to: end).day ?? 0
    }
}
