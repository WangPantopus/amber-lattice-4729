//
//  WaysICanHelpModel.swift
//  Pantopus
//
//  "Ways I Can Help" (Track A Sub-Wave 2B, spec §4 2B, §5.3; addendum `ta-core` 2B.2): one calm Settings screen, all
//  off by default and never shown to anyone else. Free Local Favors & Lending ($0) and, only while paid help is on for
//  the person, Paid Individual Help (never a regulated trade: the categories are the server's two allow-lists). Quiet
//  hours, a monthly cap per section (asked again next month by itself) and a pause for everything. The person edits a
//  copy and saves it; what comes back is what is shown. Requests sent to them privately are listed underneath.
//

import Foundation
import Observation

@Observable
@MainActor
final class WaysICanHelpModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// Off for this person, or not their row to read (404).
        case unavailable
        case failed(String)
    }

    /// One section's editable copy.
    struct Pool: Equatable {
        var enabled = false
        var categories: Set<String> = []
        var radius: Double
        var cap: Int
        var rates: [String: HelperRateDTO] = [:]
    }

    private(set) var phase: Phase = .loading
    private(set) var saved: HelperPreferenceDTO?
    var paused = false
    var favors = Pool(radius: 1.5, cap: 2)
    var paid = Pool(radius: 3, cap: 8)
    var quietOn = false
    var quietStart = WaysICanHelpModel.time("21:00")
    var quietEnd = WaysICanHelpModel.time("08:00")
    private(set) var isSaving = false
    var problem: String?
    var toast: ToastMessage?
    /// Requests sent to this person privately (`GET /invites/mine`).
    private(set) var invites: [DispatchInviteDTO] = []
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func load() async {
        do {
            let answer: HelperPreferencesEnvelope = try await api.request(DispatchEndpoints.helperPreferences())
            guard let preferences = answer.preferences else {
                phase = .unavailable
                return
            }
            // Read again when its tab comes back or payouts were set up: on a big screen what is being changed stays.
            if WideLayout.isBigScreen, isDirty { saved = preferences } else { adopt(preferences) }
            phase = .loaded
        } catch {
            guard !Task.isCancelled else { return }
            if DispatchFailure.isOff(error) {
                DispatchFlags.shared.noteOff()
                phase = .unavailable
            } else if saved == nil {
                phase = .failed(DispatchFailure.message(error, fallback: "Couldn't load your settings."))
            }
        }
        await loadInvites()
    }

    private func loadInvites() async {
        let page: DispatchInvitesPage? = try? await api.request(DispatchEndpoints.invites(businessId: nil))
        invites = page?.invites ?? []
    }

    private func adopt(_ preferences: HelperPreferenceDTO) {
        saved = preferences
        paused = preferences.paused
        favors = Self.pool(preferences.favors, radius: 1.5, cap: 2)
        paid = Self.pool(preferences.paid, radius: 3, cap: 8)
        if let hours = preferences.quietHours {
            quietOn = true
            quietStart = Self.time(hours.startLocal)
            quietEnd = Self.time(hours.endLocal)
        } else {
            quietOn = false
        }
    }

    private static func pool(_ dto: HelperPoolDTO?, radius: Double, cap: Int) -> Pool {
        Pool(
            enabled: dto?.enabled ?? false,
            categories: Set(dto?.categories ?? []),
            radius: dto?.radiusMiles ?? radius,
            cap: dto?.monthlyCap ?? cap,
            rates: dto?.rateGuidance ?? [:]
        )
    }

    // MARK: - Editing

    var isDirty: Bool {
        guard let saved else { return false }
        return paused != saved.paused
            || favors != Self.pool(saved.favors, radius: 1.5, cap: 2)
            || (saved.showsPaid && paid != Self.pool(saved.paid, radius: 3, cap: 8))
            || quietOn != (saved.quietHours != nil)
            || (quietOn && quietHours != saved.quietHours)
    }

    /// A section turned on needs at least one kind of help.
    var blocker: String? {
        if favors.enabled && favors.categories.isEmpty { return "Pick at least one favor you'd do." }
        if saved?.showsPaid == true, paid.enabled, paid.categories.isEmpty { return "Pick at least one kind of paid help." }
        return nil
    }

    var canHelp: Bool {
        saved?.canHelp ?? false
    }

    private var quietHours: HelperQuietHoursDTO {
        HelperQuietHoursDTO(startLocal: Self.text(quietStart), endLocal: Self.text(quietEnd))
    }

    func toggle(_ key: String, paidPool: Bool) {
        if paidPool {
            if paid.categories.remove(key) == nil { paid.categories.insert(key) }
        } else if favors.categories.remove(key) == nil {
            favors.categories.insert(key)
        }
    }

    func setRate(_ key: String, kind: String, dollars: String) {
        guard let cents = BusinessMoneyFormat.cents(fromDollars: dollars), cents > 0 else {
            paid.rates[key] = nil
            return
        }
        // The row fills itself from what is saved: the same amount is no change.
        if let now = paid.rates[key], now.cents == cents, now.kind == kind { return }
        paid.rates[key] = HelperRateDTO(kind: kind, cents: cents)
    }

    // MARK: - Saving

    func save() async {
        guard let saved, !isSaving, blocker == nil else { return }
        problem = nil
        isSaving = true
        defer { isSaving = false }
        var body = HelperPreferencesUpdate()
        body.paused = paused
        body.favors = HelperPreferencesUpdate.Pool(
            enabled: favors.enabled,
            categories: favors.categories.sorted(),
            radiusMiles: (favors.radius * 10).rounded() / 10,
            monthlyCap: favors.cap
        )
        if saved.showsPaid {
            let rates = paid.rates.filter { paid.categories.contains($0.key) }
            body.paid = HelperPreferencesUpdate.Pool(
                enabled: paid.enabled,
                categories: paid.categories.sorted(),
                radiusMiles: (paid.radius * 10).rounded() / 10,
                monthlyCap: paid.cap,
                rateGuidance: rates
            )
        }
        body.quietHours = .some(quietOn ? quietHours : nil)
        do {
            let answer: HelperPreferencesEnvelope = try await api.request(DispatchEndpoints.updateHelperPreferences(body))
            if let preferences = answer.preferences { adopt(preferences) }
            toast = ToastMessage(text: "Saved. Only you can see this.", kind: .success)
        } catch {
            problem = DispatchFailure.message(error, fallback: "Couldn't save. Try again.")
        }
    }

    /// The one-time "I'm 18 or older" the app already asks elsewhere; then read again.
    func confirmAdult() async {
        do {
            _ = try await api.request(MoneyEndpoints.adultConfirm(), as: EmptyResponse.self)
            await load()
        } catch {
            problem = DispatchFailure.message(error, fallback: "Couldn't confirm that. Try again.")
        }
    }

    // MARK: - Times

    static func time(_ text: String) -> Date {
        let parts = text.split(separator: ":").compactMap { Int($0) }
        var components = DateComponents()
        components.hour = parts.first ?? 0
        components.minute = parts.dropFirst().first ?? 0
        return Calendar.current.date(from: components) ?? Date()
    }

    static func text(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}

extension SettingsIndexViewModel {
    /// "Ways I Can Help", after Notifications, only while "What do you need?" is on for the person.
    func waysICanHelpGroup() -> GroupedListGroup? {
        guard DispatchFlags.shared.isOn else { return nil }
        return GroupedListGroup(
            id: "waysICanHelp",
            overline: "Helping others",
            rows: [
                GroupedListRow(
                    id: "waysICanHelp",
                    label: "Ways I Can Help",
                    subtext: "Off unless you turn it on. Only you see it.",
                    control: .chevron,
                    accessibilityIdentifier: "settings.waysICanHelp"
                )
            ]
        )
    }
}
