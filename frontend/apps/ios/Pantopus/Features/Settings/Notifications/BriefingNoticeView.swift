import SwiftUI
import UIKit
import UserNotifications

/// Shares the existing preferences and acknowledgement with notification settings.
/// It also asks once about Suggestions from Pantopus (AI assistant phase 2
/// contract §3.4) while the server holds no answer: on a later launch than the
/// briefing notice, never right behind it.
///
/// The briefing notice is also where the phone's notification question is
/// asked, not at launch; so it shows again on a phone that hasn't answered,
/// for an account that has seen it elsewhere. While it asks it follows Apple's
/// rule for a screen before a permission alert: one button, "Continue", that
/// opens the alert, and no way to leave without it.
struct BriefingNoticeView: View {
    /// False while something else is asking (RootTabView: the "Keep this
    /// address handy" step, a plan or post opened by a link): the notice waits.
    var mayShow = true
    /// The tab on screen: Place to Today is an arrival too, with nothing else changed.
    var tab: RootTab?

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The first minutes in the app are the person's own: on the first open a
    /// notice waits three minutes, and then for the next arrival on Place or
    /// Today. That open still asks, since this is where notifications are
    /// allowed. Android: `RootTabScreen`'s `pastFirstMinutes`.
    @State private var pastFirstMinutes = false
    @State private var model = NotificationSettingsViewModel()
    /// This phone hasn't answered the notification question yet.
    @State private var needsPermission = false
    /// The briefing notice showed during this launch: Suggestions waits for the next one.
    @MainActor private static var briefingShownThisLaunch = false
    /// When this account first came here on this phone, with the simpler Today.
    private static let firstVisitKey = "pantopus.briefingNotice.firstVisit."
    /// Set during this launch: this is the first visit.
    @MainActor private static var firstVisitThisLaunch = false
    /// "Continue" asked this phone the notification question.
    private static let askedHereKey = "pantopus.briefingNotice.askedForNotifications"
    private var scope: HomeClaimSessionScope {
        model.sessionScope
    }

    private struct Notice: Identifiable {
        enum Kind { case briefing, suggestions }
        let id = UUID()
        let kind: Kind
        var preferences: NotificationPreferencesDTO
    }

    @State private var notice: Notice?
    @State private var managing = false
    @State private var saving = false
    @State private var acknowledged = false
    @State private var error: String?
    @State private var suggestionsError: String?
    /// Suggestions were on before the app asked who may run them, and this person hasn't been asked: the Pantopus AI
    /// notice comes once by itself.
    @State private var owesAINotice = false

    var body: some View {
        Color.clear.frame(width: 0, height: 0)
            .task { await load() }
            .task(id: owesAINotice) { if owesAINotice { await askAboutAI() } }
            // No guidance card while this sheet is deciding or up (GUIDE spec §2).
            .onChange(of: notice == nil) { _, _ in noteGuidanceWait() }
            .onChange(of: mayShow, initial: true) { _, _ in noteFirstMinutes() }
            .onChange(of: tab) { _, _ in noteFirstMinutes() }
            .onChange(of: GuidanceCenter.shared.open.isFirst) { _, _ in noteFirstMinutes() }
            .onDisappear { GuidanceCenter.shared.briefingNoticeBusy = false }
            .sheet(item: Binding(get: { mayShow && pastFirstMinutes ? notice : nil }, set: { notice = $0 })) { shown in
                if shown.kind == .suggestions {
                    suggestionsNotice
                } else if managing {
                    NavigationStack {
                        NotificationSettingsView { notice = nil }
                    }
                    .dismissesOnEscape()
                    // The whole settings page: page-sized on an iPad, not the notice's card.
                    .presentationSizingPageOnIPad()
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: Spacing.s4) {
                            Text("Your daily briefings")
                                .font(.title2.bold())
                            Text(summary(shown.preferences))
                            Text("Times follow your briefing location’s time zone. We only notify you when there’s something useful.")
                            Text(
                                "Change the times or turn either briefing off in Settings → Notifications. " +
                                    "Your \(DeviceWords.plainName) also needs to allow Pantopus notifications."
                            )
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            if let error { Text(error).foregroundStyle(Theme.Color.error) }
                            if needsPermission {
                                PrimaryButton(title: "Continue", isLoading: saving) {
                                    await allowNotifications()
                                }
                                .accessibilityIdentifier("briefingNoticeAllowNotifications")
                            } else {
                                PrimaryButton(title: "Manage notifications", isLoading: saving) {
                                    managing = true
                                }
                                GhostButton(title: "Got it", isEnabled: !saving) {
                                    notice = nil
                                }
                            }
                        }
                        .padding(Spacing.s6)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .foregroundStyle(Theme.Color.appText)
                    .closesOnEscape("Got it", enabled: !saving && !needsPermission) { notice = nil }
                    .presentationDetentsFittingContentOnIPad(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
                    .interactiveDismissDisabled(saving || needsPermission)
                    .accessibilityIdentifier("briefingDefaultsNotice")
                    .task { _ = await recordNotice() }
                }
            }
    }

    /// "Turn on" and "Not now" each save the answer; the notice never comes
    /// back once the server holds one.
    private var suggestionsNotice: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                HStack(spacing: Spacing.s2) {
                    AskPantopusGlyph(size: 20)
                    Text(NotificationSettingsViewModel.suggestionsTitle)
                        .font(.title2.bold())
                }
                Text(NotificationSettingsViewModel.suggestionsCaption)
                Text(AINoticeCopy.suggestions)
                if let privacy = AINoticeCopy.privacy {
                    Link("Privacy policy", destination: privacy)
                        .underline()
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("suggestionsNoticePrivacy")
                }
                Text("You can change this in Settings → Notifications.")
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let suggestionsError { Text(suggestionsError).foregroundStyle(Theme.Color.error) }
                PrimaryButton(title: "Turn on", isLoading: saving) {
                    await answerSuggestions(true)
                }
                .accessibilityIdentifier("suggestionsNoticeTurnOn")
                GhostButton(title: "Not now", isEnabled: !saving) {
                    await answerSuggestions(false)
                }
                .accessibilityIdentifier("suggestionsNoticeNotNow")
            }
            .padding(Spacing.s6)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(Theme.Color.appText)
        .closesOnEscape("Not now", enabled: !saving) { Task { await answerSuggestions(false) } }
        .presentationDetentsFittingContentOnIPad(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
        // One tap answers it; closing it without one would only bring it back.
        .interactiveDismissDisabled()
        .accessibilityIdentifier("suggestionsNotice")
    }

    /// The times in the phone's own clock style ("On at 7:30 AM"), as Settings → Notifications shows them.
    private func summary(_ prefs: NotificationPreferencesDTO) -> String {
        let morningTime = NotificationSettingsViewModel.clockLabel(prefs.dailyBriefingTimeLocal)
        let eveningTime = NotificationSettingsViewModel.clockLabel(prefs.eveningBriefingTimeLocal)
        let morning = prefs.dailyBriefingEnabled ? "On at \(morningTime)" : "Off"
        let evening = prefs.eveningBriefingEnabled ? "On at \(eveningTime)" : "Off"
        return "Morning: \(morning)\nEvening: \(evening)"
    }

    /// Asked while the server knows the switch and holds no answer.
    private static func asksAboutSuggestions(_ prefs: NotificationPreferencesDTO) -> Bool {
        prefs.suggestionsSupported && prefs.suggestionsEnabled == nil
    }

    private func noteGuidanceWait() {
        GuidanceCenter.shared.briefingNoticeBusy = notice != nil && mayShow && pastFirstMinutes
    }

    private func noteFirstMinutes() {
        let open = GuidanceCenter.shared.open
        if mayShow, !open.isFirst || open.firstMinutesOver { pastFirstMinutes = true }
        noteGuidanceWait()
    }

    private func load() async {
        GuidanceCenter.shared.briefingNoticeBusy = true
        defer { noteGuidanceWait() }
        do {
            try scope.requireCurrent()
            let response = try await model.readPreferences(force: true)
            try Task.checkCancellation()
            try scope.requireCurrent()
            let prefs = response.preferences
            needsPermission = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .notDetermined
            try scope.requireCurrent()
            // Until "Continue" has asked this phone, for an account that saw the notice elsewhere.
            let askHere = needsPermission && !UserDefaults.standard.bool(forKey: Self.askedHereKey)
            if prefs.suggestionsEnabled == true, prefs.dailyBriefingPromptedAt != nil, !askHere, !Self.briefingShownThisLaunch {
                owesAINotice = await AINotice.shared.mayComeByItself()
            }
            guard await mayOpenByItself() else { return }
            try scope.requireCurrent()
            if prefs.dailyBriefingPromptedAt == nil || askHere {
                Self.briefingShownThisLaunch = true
                notice = Notice(kind: .briefing, preferences: prefs)
            } else if Self.asksAboutSuggestions(prefs), !Self.briefingShownThisLaunch {
                notice = Notice(kind: .suggestions, preferences: prefs)
            }
        } catch { /* Try again on the next app entry; never block sign-in. */ }
    }

    /// Their morning brief is the plain one until they answer, and nothing else tells them why. On Today, in a moment
    /// with nothing else going on; "Not now" is an answer too, and Settings → Notifications keeps the way back.
    @MainActor
    private func askAboutAI() async {
        while !Task.isCancelled {
            if pastFirstMinutes, GuidanceCenter.shared.todayIsQuiet {
                // Asked meanwhile, by a use of Pantopus AI.
                guard await AINotice.shared.mayComeByItself() else { return }
                if GuidanceCenter.shared.todayIsQuiet {
                    GuidanceCenter.shared.briefingNoticeBusy = true
                    defer { noteGuidanceWait() }
                    _ = await AINotice.shared.allows(why: AINoticeCopy.suggestionsWait)
                    return
                }
            }
            try? await Task.sleep(for: .seconds(1))
        }
    }

    /// With the simpler Today nothing lies over its first question: both notices wait for the second visit, and then for
    /// a moment without another question open. With its switch off they come as they did.
    @MainActor
    private func mayOpenByItself() async -> Bool {
        await TakenCareOfFlags.shared.askedOnce()
        guard TakenCareOfFlags.shared.isOn else { return true }
        let key = Self.firstVisitKey + (PlansStoreReads.viewerId ?? "")
        if UserDefaults.standard.object(forKey: key) == nil {
            UserDefaults.standard.set(Date(), forKey: key)
            Self.firstVisitThisLaunch = true
        }
        guard !Self.firstVisitThisLaunch else { return false }
        while AppWindow.isCovered {
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return false }
        }
        return true
    }

    /// The phone's notification question, with the reason on screen.
    @MainActor
    private func allowNotifications() async {
        // Asked once whatever the answer: a phone that says no is told in Settings → Notifications.
        UserDefaults.standard.set(true, forKey: Self.askedHereKey)
        let granted = await (try? UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() }
        needsPermission = false
        notice = nil
    }

    @MainActor
    private func answerSuggestions(_ isOn: Bool) async {
        guard !saving else { return }
        saving = true
        suggestionsError = nil
        defer { saving = false }
        do {
            try scope.requireCurrent()
            _ = try await model.savePreferences(["suggestions_enabled": .bool(isOn)], generation: model.store.generation)
            try scope.requireCurrent()
            // This notice says who runs Pantopus AI too: the assistant doesn't ask again.
            if isOn { await AINotice.shared.agreed() }
            notice = nil
        } catch {
            // "Not now" closes anyway: the notice asks again on the next launch.
            guard scope.isCurrent, isOn else {
                notice = nil
                return
            }
            suggestionsError = "Couldn’t turn on Suggestions. You can turn them on in Settings → Notifications."
        }
    }

    @MainActor
    private func recordNotice() async -> Bool {
        if acknowledged { return scope.isCurrent }
        guard !saving else { return false }
        saving = true
        error = nil
        defer { saving = false }
        do {
            try scope.requireCurrent()
            let response = try await model.savePreferences([
                "daily_briefing_prompted": .bool(true),
                "device_timezone": .string(TimeZone.autoupdatingCurrent.identifier)
            ], generation: model.store.generation)
            try Task.checkCancellation()
            try scope.requireCurrent()
            notice?.preferences = response.preferences
            acknowledged = response.preferences.dailyBriefingPromptedAt != nil
            return acknowledged
        } catch {
            guard scope.isCurrent else { notice = nil
                return false
            }
            self.error = "Couldn’t save your briefing settings. You can change them in notification settings."
            return false
        }
    }
}
