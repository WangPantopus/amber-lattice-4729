//
//  NotificationSettingsViewModel.swift
//  Pantopus
//
//  A14.5 — Notification & briefing preferences, backed by
//  `GET/PUT /api/hub/preferences` (`backend/routes/hub.js:648` / `:716`),
//  and the account-wide Push switch, backed by `GET/PATCH /api/users/profile`
//  (`backend/routes/users.js:2765` / `:2891`), the route the web saves it on.
//
//  Six cards, projected onto the shared GroupedList archetype and
//  mirrored row-for-row in the Android `NotificationSettingsViewModel`:
//    Account          — the Push switch. Off, nothing below reaches a phone,
//                       and a helper line under the card says so.
//    Briefings        — morning + evening enable toggles, each revealing
//                       a send-time chip strip when on.
//    Suggestions      — "Suggestions from Pantopus" (AI assistant phase 2
//                       contract §3.4), revealing the "Fewer like this"
//                       reset when on. Only when the server knows the switch.
//    Alert preferences— weather / AQI / home reminders / gig updates /
//                       mail summary switches.
//    Quiet hours      — one toggle (start-time presence is the server's
//                       on/off signal) plus From / Until chip strips.
//    Briefing location— radio over `primary_home | viewing_location |
//                       device_location`.
//
//  Mutations are optimistic and debounce-saved on a 600 ms timer, so a
//  burst of taps collapses into one PUT carrying the merged patch (RN
//  debounces the same window at `notification-preferences.tsx:62-75`
//  but drops all but the last key — we merge instead). A failed PUT
//  toasts and re-fetches, which rolls the row back to server truth.
//
//  Times go over the wire as `HH:mm` strings: Joi rejects anything else
//  (`hub.js:699-709`), so never send them in the display locale. On screen
//  they read in the phone's own clock style (`clockLabel`).
//

// Live refresh while open (Instant Screens) pushed this past 500 lines.
// swiftlint:disable type_body_length file_length

import Foundation
import Observation
import UIKit
import UserNotifications

@Observable
@MainActor
public final class NotificationSettingsViewModel: GroupedListDataSource {
    public var title: String {
        "Notifications"
    }

    /// Which zone the server interprets the briefing times in. Pinned
    /// under the last card so `07:30` is never ambiguous.
    public var footerCaption: String? {
        guard let zone = preferences?.dailyBriefingTimezone, !zone.isEmpty else { return nil }
        return "Briefing times use \(zone)"
    }

    public private(set) var state: GroupedListState = .loading

    /// Transient save / load feedback, mirroring RN's toasts
    /// (`notification-preferences.tsx:48`, `:69`, `:71`). The view
    /// renders it and clears it after the auto-dismiss delay.
    public var toast: ToastMessage?
    var showsTeams = false
    private var canChooseTeams = false

    /// Server truth, mutated optimistically ahead of the debounced PUT.
    public private(set) var preferences: NotificationPreferencesDTO?

    /// The account-wide Push switch (`MailPreferences.push_notifications`), also
    /// mutated optimistically. Nil until the server's value is known: the row
    /// shows then, and never guesses.
    private var accountPush: Bool?
    /// What the server last confirmed: where a failed save goes back to.
    private var confirmedAccountPush: Bool?

    /// What Suggestions wait for while they are on: the person's OK, or their Pantopus AI switch. Nil: nothing known.
    private var suggestionsStanding: AINotice.Standing?

    /// iOS has notifications turned off for Pantopus, so nothing below can
    /// arrive until they are back on in Settings.
    public private(set) var systemNotificationsDenied = false

    let api: APIClient
    /// Your preferences as last read or saved (You: fresh 10 minutes); see `+Copy`.
    let store: ScreenStore
    let sessionScope: HomeClaimSessionScope
    private let saveDebounce: Duration
    private let systemAuthorization: @Sendable () async -> UNAuthorizationStatus
    /// Wire-name keys accumulated since the last flush. Merged rather
    /// than replaced so a burst of taps on different rows all persist.
    private var pendingPatch: [String: JSONValue] = [:]
    private var pendingPatchGeneration = 0
    /// The switch's value waiting to save, beside the patch. It goes to its own
    /// route, whose failure touches only this row, so it counts its own edits.
    private var pendingAccountPush: Bool?
    private var accountPushEdits = 0
    private var saveTask: Task<Void, Never>?
    private var saveInFlight = false
    private var saveRevision = 0

    init(
        api: APIClient = .shared,
        saveDebounce: Duration = .milliseconds(600),
        systemAuthorization: @escaping @Sendable () async -> UNAuthorizationStatus = {
            await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        },
        identity: (() -> String?)? = nil
    ) {
        self.api = api
        store = ScreenStore.store(for: api)
        sessionScope = HomeClaimSessionScope(api: api, identity: identity)
        self.saveDebounce = saveDebounce
        self.systemAuthorization = systemAuthorization
        preferences = storedPreferences()
        accountPush = storedAccountPush()
        confirmedAccountPush = accountPush
        if preferences != nil { state = .loaded(groups()) }
    }

    // MARK: - GroupedListDataSource

    public var banner: GroupedListBanner? {
        guard systemNotificationsDenied else { return nil }
        return GroupedListBanner(
            icon: .bellOff,
            title: "Notifications are off",
            subtitle: "Turn them on in Settings to get alerts from Pantopus.",
            actionLabel: "Open Settings"
        )
    }

    public func tapBanner() async {
        guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
        _ = await UIApplication.shared.open(url)
    }

    /// The switch lives in iOS Settings, so re-read it on load and whenever
    /// the app comes back to the foreground.
    public func refreshSystemPermission() async {
        systemNotificationsDenied = await systemAuthorization() == .denied
    }

    public func load() async {
        if preferences == nil { state = .loading }
        await refreshSystemPermission()
        if PlansFlags.shared.plans {
            let games: PlanGamesResponse? = try? await api.request(PlansEndpoints.games())
            if preferencesScopeIsCurrent { canChooseTeams = games?.sports?.canChoose == true }
        }
        await fetch(force: false)
        await fetchAccountPush()
        await readSuggestionsStanding()
    }

    public func refresh() async {
        await fetch(force: true)
        await fetchAccountPush()
        await readSuggestionsStanding()
    }

    private func readSuggestionsStanding() async {
        guard preferences?.suggestionsEnabled == true,
              let standing = await AINotice.shared.standing(), preferencesScopeIsCurrent else { return }
        suggestionsStanding = standing
        screenChanged()
    }

    /// `profile:me` while the screen is open (a change on another device, or
    /// this phone's own save coming back): re-read what went stale. Not while
    /// a change here waits to save or is saving: its reply is the newer copy.
    public func refreshFromSignal() async {
        guard saveTask == nil, !saveInFlight, pendingPatch.isEmpty else { return }
        await fetch(force: false)
        await fetchAccountPush()
    }

    /// "Reset 'Fewer like this'": every kind of suggestion comes back.
    public func tapRow(_ rowId: String) async {
        if rowId == "plans.teams", canChooseTeams, preferencesScopeIsCurrent { showsTeams = true
            return
        }
        if rowId == RowID.suggestionsWait { return await letSuggestionsStart() }
        guard rowId == RowID.suggestionsReset, preferencesScopeIsCurrent, let prefs = preferences else { return }
        guard !prefs.activeSuggestionMutes().isEmpty else {
            toast = ToastMessage(text: "Nothing is muted", kind: .neutral)
            return
        }
        preferences?.suggestionsMuted = [:]
        enqueue(["suggestions_muted": .object([:])])
    }

    public func setSlider(_: String, index _: Int) async {}

    public func toggleRow(_ rowId: String, isOn: Bool) async {
        guard preferencesScopeIsCurrent, preferences != nil else { return }
        if rowId == RowID.pushNotifications {
            await setAccountPush(isOn)
        } else if rowId == RowID.reviewReminders {
            preferences?.reviewRemindersEnabled = isOn
            enqueue(["review_reminders_enabled": .bool(isOn)])
        } else if rowId == RowID.suggestions, isOn {
            await turnOnSuggestions()
        } else {
            togglePreference(rowId, isOn: isOn)
        }
    }

    /// Pantopus AI writes them: who runs it is told first, once per account. "Not now" puts the switch back.
    private func turnOnSuggestions() async {
        let before = preferences?.suggestionsEnabled
        preferences?.suggestionsEnabled = true
        guard await AINotice.shared.allows(), preferencesScopeIsCurrent else {
            preferences?.suggestionsEnabled = before
            return
        }
        enqueue(["suggestions_enabled": .bool(true)])
        await readSuggestionsStanding()
    }

    /// The row under the switch while Suggestions wait: the notice, and Pantopus AI on again where it was off.
    private func letSuggestionsStart() async {
        guard preferencesScopeIsCurrent, await AINotice.shared.allows(), preferencesScopeIsCurrent else { return }
        if suggestionsStanding == .off, await MomentsStudioAI.shared.set(true) != true {
            toast = ToastMessage(text: "Couldn\u{2019}t turn on Pantopus AI. Try again.", kind: .error)
            return
        }
        guard preferencesScopeIsCurrent else { return }
        suggestionsStanding = .ready
        screenChanged()
    }

    private func togglePreference(_ rowId: String, isOn: Bool) {
        switch rowId {
        case RowID.morningBriefing:
            preferences?.dailyBriefingEnabled = isOn
            enqueue(["daily_briefing_enabled": .bool(isOn)])
        case RowID.eveningBriefing:
            preferences?.eveningBriefingEnabled = isOn
            enqueue(["evening_briefing_enabled": .bool(isOn)])
        case RowID.weatherAlerts:
            preferences?.weatherAlertsEnabled = isOn
            enqueue(["weather_alerts_enabled": .bool(isOn)])
        case RowID.aqiAlerts:
            preferences?.aqiAlertsEnabled = isOn
            enqueue(["aqi_alerts_enabled": .bool(isOn)])
        case RowID.homeReminders:
            preferences?.homeRemindersEnabled = isOn
            enqueue(["home_reminders_enabled": .bool(isOn)])
        case RowID.gigUpdates:
            preferences?.gigUpdatesEnabled = isOn
            enqueue(["gig_updates_enabled": .bool(isOn)])
        case RowID.moments:
            preferences?.momentsEnabled = isOn
            enqueue(["moments_enabled": .bool(isOn)])
        case RowID.beaconPush:
            preferences?.beaconPushEnabled = isOn
            enqueue(["beacon_push_enabled": .bool(isOn)])
        case RowID.mailSummary:
            preferences?.mailSummaryEnabled = isOn
            enqueue(["mail_summary_enabled": .bool(isOn)])
        case RowID.quietHours:
            setQuietHours(enabled: isOn)
        case RowID.suggestions:
            preferences?.suggestionsEnabled = isOn
            enqueue(["suggestions_enabled": .bool(isOn)])
        default:
            break
        }
    }

    public func selectChip(_ rowId: String, value: String) async {
        guard preferencesScopeIsCurrent, preferences != nil else { return }
        switch rowId {
        case RowID.morningTime:
            preferences?.dailyBriefingTimeLocal = value
            enqueue(["daily_briefing_time_local": .string(value)])
        case RowID.eveningTime:
            preferences?.eveningBriefingTimeLocal = value
            enqueue(["evening_briefing_time_local": .string(value)])
        case RowID.quietHoursStart:
            preferences?.quietHoursStartLocal = value
            enqueue(["quiet_hours_start_local": .string(value)])
        case RowID.quietHoursEnd:
            preferences?.quietHoursEndLocal = value
            enqueue(["quiet_hours_end_local": .string(value)])
        default:
            break
        }
    }

    /// Every chip row here is a time: "7:30 AM", or "07:30" with 24-hour time on. The option saves as it is.
    public func chipLabel(_: String, value: String) -> String {
        Self.clockLabel(value)
    }

    public func selectRadio(_ rowId: String) async {
        guard preferencesScopeIsCurrent, preferences != nil,
              let option = Self.locationOptions.first(where: { $0.rowId == rowId })
        else { return }
        preferences?.locationMode = option.mode.rawValue
        enqueue(["location_mode": .string(option.mode.rawValue)])
    }

    // MARK: - Networking

    private func fetch(force: Bool, keepsFailureToast: Bool = false) async {
        guard preferencesScopeIsCurrent else { return }
        // A change made here while the read is out is newer than its reply
        // (the change's own save answers it), so that reply is dropped.
        let edits = saveRevision
        let generation = store.generation
        do {
            let response = try await readPreferences(force: force)
            guard preferencesScopeIsCurrent, generation == store.generation, edits == saveRevision else { return }
            preferences = response.preferences
            state = .loaded(groups())
        } catch {
            guard preferencesScopeIsCurrent, generation == store.generation,
                  edits == saveRevision, !(error is CancellationError) else { return }
            guard preferences != nil else {
                state = .error(
                    message: (error as? APIError)?.errorDescription
                        ?? "Couldn't load your notification preferences."
                )
                return
            }
            // We already have something on screen — keep it and surface
            // the failure as a toast, exactly like RN.
            if !keepsFailureToast {
                toast = ToastMessage(text: "Failed to load preferences", kind: .error)
            }
            state = .loaded(groups())
        }
    }

    /// The switch's value from the server. Not while a change here waits to
    /// save or is saving: its reply is the newer value.
    private func fetchAccountPush(afterFailedSave: Bool = false) async {
        guard preferencesScopeIsCurrent, afterFailedSave || (pendingAccountPush == nil && !saveInFlight) else { return }
        let edits = accountPushEdits
        do {
            guard let value = try await readAccountPush(), edits == accountPushEdits else { return }
            accountPush = value
            confirmedAccountPush = value
            if preferences != nil { state = .loaded(groups()) }
        } catch {
            // Offline with the row showing, it stays as it is, quietly. Only a
            // row that can't show at all says so, like the screen's own read.
            guard accountPush == nil, preferences != nil, !afterFailedSave, !(error is CancellationError) else { return }
            toast = ToastMessage(text: "Failed to load preferences", kind: .error)
        }
    }

    /// Saved at once, not after the screen's debounce: turning it off and going
    /// straight back must still count, and this save outlives the screen.
    private func setAccountPush(_ isOn: Bool) async {
        dropPendingFromAnEarlierGeneration()
        accountPushEdits += 1
        accountPush = isOn
        pendingAccountPush = isOn
        state = .loaded(groups())
        await flushPendingSave()
    }

    /// Clear cache since the last edit: what was waiting belonged to it.
    private func dropPendingFromAnEarlierGeneration() {
        if pendingPatchGeneration != store.generation {
            pendingPatch = [:]
            pendingAccountPush = nil
        }
        pendingPatchGeneration = store.generation
    }

    /// Apply locally, re-project, and (re)arm the debounce timer.
    private func enqueue(_ patch: [String: JSONValue]) {
        saveRevision += 1
        dropPendingFromAnEarlierGeneration()
        for (key, value) in patch {
            pendingPatch[key] = value
        }
        state = .loaded(groups())
        saveTask?.cancel()
        let delay = saveDebounce
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard let self, !Task.isCancelled else { return }
            // New taps may cancel a timer, never a request already in flight.
            saveTask = nil
            await flushPendingSave()
        }
    }

    /// Test seam — drain the debounce window immediately.
    func flushPendingSaveNow() async {
        saveTask?.cancel()
        saveTask = nil
        await flushPendingSave()
    }

    private func flushPendingSave() async {
        guard !saveInFlight else { return }
        saveInFlight = true
        defer { saveInFlight = false }
        while !pendingPatch.isEmpty || pendingAccountPush != nil {
            guard preferencesScopeIsCurrent, pendingPatchGeneration == store.generation, !Task.isCancelled else {
                pendingPatch = [:]
                pendingAccountPush = nil
                return
            }
            if let isOn = pendingAccountPush {
                await flushAccountPush(isOn, generation: pendingPatchGeneration)
                continue
            }
            let patch = pendingPatch
            let revision = saveRevision
            let generation = pendingPatchGeneration
            pendingPatch = [:]
            do {
                let response = try await savePreferences(patch, generation: generation)
                guard preferencesScopeIsCurrent, generation == store.generation else { continue }
                guard revision == saveRevision else { continue }
                preferences = response.preferences
                state = .loaded(groups())
                toast = ToastMessage(text: "Saved", kind: .success)
            } catch {
                guard preferencesScopeIsCurrent, generation == store.generation, !(error is CancellationError) else {
                    // A newer edit after Clear cache belongs to the new generation.
                    // The loop checks it independently of this discarded reply.
                    continue
                }
                guard revision == saveRevision else { continue }
                // A failed re-fetch must not leave the unsaved optimistic value on screen.
                // The existing account-scoped store holds the last confirmed server reply.
                preferences = storedPreferences()
                state = preferences == nil ? .loading : .loaded(groups())
                toast = ToastMessage(text: "Failed to save", kind: .error)
                // The save's failure is the news: a re-read that fails too keeps it.
                await fetch(force: true, keepsFailureToast: true)
            }
        }
    }

    /// One save of the switch. A failure rolls back to what the server last
    /// confirmed, toasts and re-reads, like the rest of the screen.
    private func flushAccountPush(_ isOn: Bool, generation: Int) async {
        let edits = accountPushEdits
        pendingAccountPush = nil
        do {
            let saved = try await saveAccountPush(isOn, generation: generation)
            confirmedAccountPush = saved
            guard edits == accountPushEdits else { return }
            accountPush = saved
            state = .loaded(groups())
            toast = ToastMessage(text: "Saved", kind: .success)
        } catch {
            guard preferencesScopeIsCurrent, generation == store.generation,
                  edits == accountPushEdits, !(error is CancellationError) else { return }
            accountPush = confirmedAccountPush
            state = .loaded(groups())
            toast = ToastMessage(text: "Failed to save", kind: .error)
            await fetchAccountPush(afterFailedSave: true)
        }
    }

    private func setQuietHours(enabled: Bool) {
        if enabled {
            preferences?.quietHoursStartLocal = Self.defaultQuietStart
            preferences?.quietHoursEndLocal = Self.defaultQuietEnd
            enqueue([
                "quiet_hours_start_local": .string(Self.defaultQuietStart),
                "quiet_hours_end_local": .string(Self.defaultQuietEnd)
            ])
        } else {
            preferences?.quietHoursStartLocal = nil
            preferences?.quietHoursEndLocal = nil
            enqueue([
                "quiet_hours_start_local": .null,
                "quiet_hours_end_local": .null
            ])
        }
    }

    // MARK: - Group projection

    /// The Duo opened or closed: the Push card's words are made for one or the other (`pushGroup`).
    func screenChanged() {
        guard preferences != nil, case .loaded = state else { return }
        state = .loaded(groups())
    }

    private func groups() -> [GroupedListGroup] {
        guard let prefs = preferences else { return [] }
        var groups: [GroupedListGroup] = []
        if let accountPush { groups.append(pushGroup(isOn: accountPush)) }
        groups.append(briefingsGroup(prefs))
        if prefs.suggestionsSupported {
            groups.append(suggestionsGroup(prefs))
        }
        groups.append(alertsGroup(prefs))
        groups.append(quietHoursGroup(prefs))
        groups.append(locationGroup(prefs))
        if canChooseTeams {
            groups.append(GroupedListGroup(id: "plans", overline: "Plans", rows: [
                GroupedListRow(id: "plans.teams", label: "Games and teams", control: .chevron)
            ]))
        }
        return groups
    }

    /// The same switch as Profile → Settings on the web. It isn't the phone's
    /// own notification permission, which is the banner above.
    private func pushGroup(isOn: Bool) -> GroupedListGroup {
        // On a big screen half of the groups stand in the column beside it.
        let place = WideLayout.isBigScreen ? "here" : "below"
        return GroupedListGroup(
            id: GroupID.push,
            overline: "Account",
            helper: isOn ? nil : "Push is off, so nothing \(place) will reach your \(DeviceWords.plainName).",
            rows: [
                GroupedListRow(
                    id: RowID.pushNotifications,
                    label: "Push notifications",
                    subtext: "Alerts on all your devices",
                    control: .toggle(isOn: isOn)
                )
            ]
        )
    }

    private func briefingsGroup(_ prefs: NotificationPreferencesDTO) -> GroupedListGroup {
        var rows: [GroupedListRow] = [
            GroupedListRow(
                id: RowID.morningBriefing,
                label: "Morning Briefing",
                subtext: "Current weather plus the most relevant thing for today",
                control: .toggle(isOn: prefs.dailyBriefingEnabled)
            )
        ]
        if prefs.dailyBriefingEnabled {
            rows.append(
                GroupedListRow(
                    id: RowID.morningTime,
                    label: "Briefing Time",
                    subtext: "Choose when this briefing arrives",
                    control: .chips(
                        options: Self.morningTimeOptions,
                        selected: prefs.dailyBriefingTimeLocal
                    )
                )
            )
        }
        rows.append(
            GroupedListRow(
                id: RowID.eveningBriefing,
                label: "Evening Briefing",
                subtext: "Tomorrow's forecast plus one useful thing to handle tonight",
                control: .toggle(isOn: prefs.eveningBriefingEnabled)
            )
        )
        if prefs.eveningBriefingEnabled {
            rows.append(
                GroupedListRow(
                    id: RowID.eveningTime,
                    label: "Briefing Time",
                    subtext: "Choose when this briefing arrives",
                    control: .chips(
                        options: Self.eveningTimeOptions,
                        selected: prefs.eveningBriefingTimeLocal
                    )
                )
            )
        }
        return GroupedListGroup(id: GroupID.briefings, overline: "Briefings", rows: rows)
    }

    /// Off until the person turns it on: a switch never set reads as off.
    /// Its reset row shows while it is on.
    private func suggestionsGroup(_ prefs: NotificationPreferencesDTO) -> GroupedListGroup {
        let isOn = prefs.suggestionsEnabled == true
        var rows: [GroupedListRow] = [
            GroupedListRow(
                id: RowID.suggestions,
                label: Self.suggestionsTitle,
                subtext: Self.suggestionsCaption,
                control: .toggle(isOn: isOn)
            )
        ]
        if isOn, let waits = suggestionsWaitRow {
            rows.append(waits)
        } else if isOn {
            let muted = prefs.activeSuggestionMutes().count
            rows.append(
                GroupedListRow(
                    id: RowID.suggestionsReset,
                    label: "Reset \u{201C}Fewer like this\u{201D}",
                    subtext: muted == 0
                        ? "Nothing is muted right now"
                        : "Bring back the suggestions you asked to see less of",
                    control: .chipStatus(
                        label: muted == 0 ? "None" : "\(muted) muted",
                        tone: muted == 0 ? .neutral : .info,
                        includesChevron: false
                    )
                )
            )
        }
        return GroupedListGroup(id: GroupID.suggestions, overline: "Suggestions", rows: rows)
    }

    /// In place of the reset row while the switch is on and nothing is written: why, and the way on.
    private var suggestionsWaitRow: GroupedListRow? {
        let (label, subtext): (String, String)
        switch suggestionsStanding {
        case .waitsForOK:
            label = "Waiting for your OK"
            subtext = "Pantopus AI writes suggestions. Until you say yes, your morning briefing comes without them."
        case .off:
            label = "Turn on Pantopus AI"
            subtext = "It writes suggestions, and it\u{2019}s off. Until it\u{2019}s on, your morning briefing comes without them."
        case .ready, nil:
            return nil
        }
        return GroupedListRow(id: RowID.suggestionsWait, label: label, subtext: subtext, control: .chevron)
    }

    private func alertsGroup(_ prefs: NotificationPreferencesDTO) -> GroupedListGroup {
        GroupedListGroup(
            id: GroupID.alerts,
            overline: "Alert preferences",
            helper: "A payment that fails or needs you, and decisions about your home, are never turned off here.",
            rows: [
                GroupedListRow(
                    id: RowID.weatherAlerts,
                    label: "Weather Alerts",
                    subtext: "Severe weather and storm warnings",
                    control: .toggle(isOn: prefs.weatherAlertsEnabled)
                ),
                GroupedListRow(
                    id: RowID.aqiAlerts,
                    label: "Air Quality Alerts",
                    subtext: "Unhealthy AQI notifications",
                    control: .toggle(isOn: prefs.aqiAlertsEnabled)
                ),
                GroupedListRow(
                    id: RowID.homeReminders,
                    label: "Home Reminders",
                    // Launch cut #7 (Household extras): bills and the calendar are hidden.
                    subtext: LaunchFeatures.householdExtras ? "Bills, tasks, and calendar events" : "Household tasks and reminders",
                    control: .toggle(isOn: prefs.homeRemindersEnabled)
                ),
                GroupedListRow(
                    id: RowID.gigUpdates,
                    label: "Gig Updates",
                    subtext: "Offers, questions, progress and payouts on your gigs",
                    control: .toggle(isOn: prefs.gigUpdatesEnabled)
                ),
                GroupedListRow(
                    id: RowID.reviewReminders,
                    label: "Review reminders",
                    subtext: "A day after you pay or visit a business",
                    control: .toggle(isOn: prefs.reviewRemindersEnabled ?? true),
                    accessibilityIdentifier: "settings.notifications.reviewReminders"
                ),
                GroupedListRow(
                    id: RowID.moments,
                    label: "Moments from your connections",
                    subtext: "When a connection adds a Moment",
                    control: .toggle(isOn: prefs.momentsEnabled ?? true),
                    accessibilityIdentifier: "settings.notifications.moments"
                ),
                GroupedListRow(
                    id: RowID.beaconPush,
                    label: "Beacon Push Notifications",
                    subtext: "Device alerts for Beacon updates. Updates stay in the app when off.",
                    control: .toggle(isOn: prefs.beaconPushEnabled)
                ),
                GroupedListRow(
                    id: RowID.mailSummary,
                    label: "Mail Summary",
                    subtext: "Daily mailbox digest",
                    control: .toggle(isOn: prefs.mailSummaryEnabled)
                )
                // Launch cut #1 (Beacon): no Beacon push toggle; launch cut #10
                // (Mailbox): no mail summary.
                // Moments: only while they're on for the account and the server keeps the switch.
            ].filter {
                ($0.id != RowID.beaconPush || LaunchFeatures.beacon) && ($0.id != RowID.mailSummary || LaunchFeatures.mailbox)
                    && ($0.id != RowID.reviewReminders || prefs.reviewRemindersEnabled != nil)
                    && ($0.id != RowID.moments || (MomentsFlags.shared.moments && prefs.momentsEnabled != nil))
            }
        )
    }

    private func quietHoursGroup(_ prefs: NotificationPreferencesDTO) -> GroupedListGroup {
        var rows: [GroupedListRow] = [
            GroupedListRow(
                id: RowID.quietHours,
                label: "Quiet Hours",
                subtext: "Silence briefings during set hours",
                control: .toggle(isOn: prefs.quietHoursEnabled)
            )
        ]
        if prefs.quietHoursEnabled {
            rows.append(
                GroupedListRow(
                    id: RowID.quietHoursStart,
                    label: "From",
                    control: .chips(
                        options: Self.quietStartOptions,
                        selected: prefs.quietHoursStartLocal ?? Self.defaultQuietStart
                    )
                )
            )
            rows.append(
                GroupedListRow(
                    id: RowID.quietHoursEnd,
                    label: "Until",
                    control: .chips(
                        options: Self.quietEndOptions,
                        selected: prefs.quietHoursEndLocal ?? Self.defaultQuietEnd
                    )
                )
            )
        }
        return GroupedListGroup(id: GroupID.quietHours, overline: "Quiet hours", helper: plansQuietHelper(prefs), rows: rows)
    }

    /// Plans holds its notifications overnight even with Quiet Hours off
    /// (backend/services/plans/planNotifications.js), so say so here.
    private func plansQuietHelper(_ prefs: NotificationPreferencesDTO) -> String? {
        guard PlansFlags.shared.plans else { return nil }
        return prefs.quietHoursEnabled
            ? "Plans notifications wait until your quiet hours end."
            : "Plans notifications at night wait until \(Self.clockLabel("08:00")) unless you set quiet hours."
    }

    private func locationGroup(_ prefs: NotificationPreferencesDTO) -> GroupedListGroup {
        GroupedListGroup(
            id: GroupID.briefingLocation,
            overline: "Briefing location",
            rows: Self.locationOptions.map { option in
                GroupedListRow(
                    id: option.rowId,
                    label: option.label,
                    control: .radio(isSelected: prefs.locationMode == option.mode.rawValue)
                )
            }
        )
    }

    // MARK: - Stable identifiers (parity contract — mirrored on Android)

    public enum GroupID {
        public static let push = "push"
        public static let briefings = "briefings"
        public static let suggestions = "suggestions"
        public static let alerts = "alerts"
        public static let quietHours = "quietHours"
        public static let briefingLocation = "briefingLocation"
    }

    public enum RowID {
        public static let pushNotifications = "push.enabled"
        public static let morningBriefing = "briefings.morning"
        public static let morningTime = "briefings.morningTime"
        public static let eveningBriefing = "briefings.evening"
        public static let eveningTime = "briefings.eveningTime"
        public static let suggestions = "suggestions.enabled"
        public static let suggestionsReset = "suggestions.resetFewer"
        public static let suggestionsWait = "suggestions.wait"
        public static let weatherAlerts = "alerts.weather"
        public static let aqiAlerts = "alerts.aqi"
        public static let homeReminders = "alerts.homeReminders"
        public static let gigUpdates = "alerts.gigUpdates"
        public static let reviewReminders = "alerts.reviewReminders"
        public static let moments = "alerts.moments"
        public static let beaconPush = "alerts.beaconPush"
        public static let mailSummary = "alerts.mailSummary"
        public static let quietHours = "quietHours.enabled"
        public static let quietHoursStart = "quietHours.start"
        public static let quietHoursEnd = "quietHours.end"
        public static let locationPrimaryHome = "briefingLocation.primaryHome"
        public static let locationViewing = "briefingLocation.viewingLocation"
        public static let locationDevice = "briefingLocation.deviceLocation"
    }

    // MARK: - Suggestions copy (contract §3.4; the notice uses it too)

    public static let suggestionsTitle = "Suggestions from Pantopus"
    public static let suggestionsCaption =
        "A morning brief with buttons, and at most two suggestions a day, never during quiet hours."

    // MARK: - Option catalogues (parity contract — mirrored on Android)

    /// One radio row in the Briefing-location card.
    public struct LocationOption: Sendable, Hashable {
        public let mode: BriefingLocationMode
        public let rowId: String
        public let label: String
    }

    /// RN `TIME_OPTIONS` (`notification-preferences.tsx:16-18`).
    public static let morningTimeOptions = [
        "06:00", "06:30", "07:00", "07:30", "08:00", "08:30", "09:00", "09:30", "10:00"
    ]
    /// RN `EVENING_TIME_OPTIONS` (`notification-preferences.tsx:20-22`).
    public static let eveningTimeOptions = [
        "17:00", "17:30", "18:00", "18:30", "19:00", "19:30", "20:00", "20:30", "21:00"
    ]
    public static let quietStartOptions = ["20:00", "21:00", "22:00", "23:00", "00:00"]
    public static let quietEndOptions = ["05:00", "06:00", "07:00", "08:00", "09:00"]
    /// RN seeds these when quiet hours are switched on
    /// (`notification-preferences.tsx:208`).
    public static let defaultQuietStart = "22:00"
    public static let defaultQuietEnd = "07:00"

    /// A wire time (`HH:mm`, a wall-clock time in the briefing zone) as the person reads times: "7:30 AM", or
    /// "07:30" with 24-hour time on. Anything else shows as it came.
    public static func clockLabel(_ wire: String) -> String {
        let parts = wire.split(separator: ":").map { Int($0) }
        guard parts.count >= 2, let hour = parts[0], let minute = parts[1], (0..<24).contains(hour), (0..<60).contains(minute)
        else { return wire }
        return SkyMoment.clockText(Double(hour * 60 + minute))
    }

    /// RN `LOCATION_MODES` (`notification-preferences.tsx:24-28`). The
    /// backend also accepts `custom`, which needs lat/lng and has no RN
    /// or native editor — a stored `custom` simply leaves all three
    /// radios unselected rather than being silently rewritten.
    public static let locationOptions: [LocationOption] = [
        LocationOption(mode: .primaryHome, rowId: RowID.locationPrimaryHome, label: "Primary Home"),
        LocationOption(
            mode: .viewingLocation,
            rowId: RowID.locationViewing,
            label: "Current Viewing Location"
        ),
        LocationOption(mode: .deviceLocation, rowId: RowID.locationDevice, label: "Device Location")
    ]
}
