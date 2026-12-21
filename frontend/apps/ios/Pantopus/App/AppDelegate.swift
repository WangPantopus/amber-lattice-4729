//
//  AppDelegate.swift
//  Pantopus
//
//  Minimal UIApplicationDelegate bridge for things SwiftUI doesn't expose:
//  push notification token registration, background task handling.
//

import Logging
import UIKit
import UserNotifications

final class AppDelegate: NSObject, UIApplicationDelegate {
    private let logger = Logger(label: "app.pantopus.ios.AppDelegate")

    /// Configure SwiftLog. Called once from `didFinishLaunching` (which runs
    /// once per process). Debug builds keep verbose `.debug` output;
    /// Release/Staging raise the floor to `.notice` so `.info`/`.debug`
    /// chatter (APNs tokens, deep-link paths, analytics breadcrumbs) never
    /// reaches the device console of a shipped build.
    private static func bootstrapLogging() {
        LoggingSystem.bootstrap { label in
            var handler = StreamLogHandler.standardError(label: label)
            #if DEBUG
            handler.logLevel = .debug
            #else
            handler.logLevel = .notice
            #endif
            return handler
        }
    }

    /// Upright on an iPhone, sideways too while the card table is up (`CardTableOrientation`); every way on an iPad and
    /// the open iPhone Duo.
    func application(_: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        CardTableOrientation.supported(in: window)
    }

    func application(
        _: UIApplication,
        didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        ChatPerformance.signposter.emitEvent("AppLaunch")
        Self.bootstrapLogging()
        // Photos load through PantopusImagePipeline, which keeps them on the phone inside
        // the storage limit and clears them with the cache (Instant Screens). The shared URL
        // cache only serves the few AsyncImage left (sign-in, upload previews): memory only,
        // and whatever earlier builds kept on disk goes now.
        URLCache.shared.removeAllCachedResponses()
        URLCache.shared = URLCache(memoryCapacity: 32 * 1024 * 1024, diskCapacity: 0)
        try? HomeDocumentTemporaryFiles.clearPreviousLaunch()
        // Files opened from chats and copies of photos sent to the assistant that an earlier run left.
        ChatMediaURL.removeLocalFiles()
        ChatLocalStore.shared.clearTemporaryUploads()
        APIClient.removeLegacyDiskCache()
        MainActor.assumeIsolated {
            // The open iPhone Duo turns every way; opening or closing it changes which ways the app may turn.
            _ = BigScreenWatch.shared
            _ = NotificationCenter.default.addObserver(forName: .duoOpenedOrClosed, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { CardTableOrientation.duoOpenedOrClosed() }
            }
            Observability.shared.start(environment: AppEnvironment.current)
            // Product analytics (PostHog). No-ops until POSTHOG_API_KEY is set,
            // so dev / CI builds send nothing. Matches Android's vendor + names.
            Analytics.start(environment: AppEnvironment.current)
            // Phase 3 (3A) — configure the Stripe SDK once at launch with the
            // publishable key resolved from Info.plist (xcconfig / .env). The
            // SDK is already linked (project.yml); we only set the key here.
            StripeBootstrap.configure(publishableKey: AppEnvironment.current.stripePublishableKey)
        }
        registerReminderCategories()
        UNUserNotificationCenter.current().delegate = self
        MainActor.assumeIsolated { AuthManager.shared.registerForPushIfAllowed() }
        return true
    }

    /// Every scene answers the iPad window's questions through
    /// `PantopusSceneDelegate` (its smallest size, where the window buttons go).
    func application(
        _: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options _: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = PantopusSceneDelegate.self
        return configuration
    }

    // MARK: - Push notifications

    private func registerReminderCategories() {
        let pickup = UNNotificationCategory(
            identifier: "PICKUP_REMINDER",
            actions: [UNNotificationAction(identifier: "BINS_OUT", title: "Bins out", options: [])],
            intentIdentifiers: [],
            options: []
        )
        let task = UNNotificationCategory(
            identifier: "TASK_REMINDER",
            actions: [
                UNNotificationAction(identifier: "TASK_DONE", title: "Done", options: [.authenticationRequired]),
                UNNotificationAction(identifier: "TASK_NOT_NOW", title: "Not now", options: [.foreground])
            ],
            intentIdentifiers: [],
            options: []
        )
        let taskDoneOnly = UNNotificationCategory(
            identifier: "TASK_REMINDER_DONE_ONLY",
            actions: [UNNotificationAction(identifier: "TASK_DONE", title: "Done", options: [.authenticationRequired])],
            intentIdentifiers: [],
            options: []
        )
        // Chat and business-inbox pushes show the sender and the message (backend
        // chatPushDelivery). While the phone hides previews (Settings › Notifications ›
        // Show Previews, When Unlocked by default) iOS shows this placeholder instead.
        let chat = UNNotificationCategory(
            identifier: "CHAT_MESSAGE",
            actions: [],
            intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: "New message",
            options: []
        )
        // Nearby Plans: PLAN_REQUEST, PLAN_REMINDER and PLAN_CHANGED with their buttons; the
        // assistant's five (Mark done, Mark solved, Fewer like this; AI phase 3 §9).
        UNUserNotificationCenter.current().setNotificationCategories(
            Set([pickup, task, taskDoneOnly, chat] + PlanPushActions.categories + AssistantPushActions.categories)
        )
    }

    func application(
        _: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        let tokenString = deviceToken.map { String(format: "%02x", $0) }.joined()
        logger.info("APNs token received")
        Task {
            // POST the APNs device token to /api/notifications/register with
            // platform=ios. The backend stores it as an APNs provider token
            // and delivers via APNs directly (no Expo). See
            // docs/push-native-migration.md.
            //
            // Persistent login (CONTRACT "Client behaviour"): the body also
            // carries `deviceId` so the backend links the token to the
            // `AuthDevice` row, and a token change re-runs
            // `POST /api/auth/devices/register` — both inside
            // `registerPushToken` → `AuthManager.pushTokenDidChange`.
            await APIClient.shared.registerPushToken(tokenString, platform: "ios")
        }
    }

    /// The app is closed by hand while it runs (swiped away): iOS stops a Moment's upload with it, so the
    /// reminder to come back and finish posting is said now.
    func applicationWillTerminate(_: UIApplication) {
        MainActor.assumeIsolated {
            var account: String?
            if case let .signedIn(user) = AuthManager.shared.state { account = user.id }
            MomentsUploadReminder.appWillTerminate(account: account)
            // The posting card on the Lock Screen says the same as that reminder.
            PostingLiveActivityController.shared.appWillTerminate()
        }
    }

    // MARK: - Background uploads

    /// The system woke the app because a Moment's file finished going up while it was closed.
    func application(
        _: UIApplication,
        handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        guard identifier == MomentsBackgroundUpload.identifier else {
            completionHandler()
            return
        }
        MomentsBackgroundUpload.shared.handleEvents(completion: completionHandler)
    }

    func application(
        _: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: any Error
    ) {
        logger.error("APNs registration failed", metadata: ["error": .string(error.localizedDescription)])
        Task { @MainActor in Observability.shared.capture(error) }
    }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
    /// Show banner + play sound even when app is in foreground — except
    /// chat pushes for the conversation the user is currently viewing.
    /// The backend's chat push carries `type: "chat_message"` and
    /// `room_id` at the top level of the APNs payload
    /// (`backend/routes/chats.js`, POST /messages, flattened by
    /// `backend/services/push/apnsClient.js:buildPayload`), and so does
    /// the business inbox notice (`business_message`) owners and staff
    /// get; when that room is registered as on-screen we suppress the
    /// banner entirely — the socket already rendered the message in place.
    nonisolated func userNotificationCenter(
        _: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        // Extract only Sendable strings before hopping to the main actor —
        // `UNNotification` must not cross.
        let userInfo = notification.request.content.userInfo
        let type = userInfo["type"] as? String
        let roomId = userInfo["room_id"] as? String
        let topicId = userInfo["topic_id"] as? String ?? userInfo["topicId"] as? String
        let recipient = userInfo["recipient_user_id"] as? String
        let belongsToCurrentAccount = await MainActor.run {
            Self.permitsNotification(type: type, recipient: recipient, allowSignedOut: false)
        }
        guard belongsToCurrentAccount else { return [] }
        if type == "chat_message" || type == "business_message", let roomId {
            let isViewingThread = await MainActor.run {
                ActiveChatThreadTracker.shared.isViewingRoom(roomId, topicId: topicId)
            }
            if isViewingThread { return [] }
        }
        // A Nearby Plans notice while the app is open: the plan on screen,
        // the map and Today read again (a "You're in" plays the reveal).
        if let type, type.hasPrefix("plan_") {
            let planId = userInfo["plan_id"] as? String
            await MainActor.run { PlansStoreReads.changed(planId: planId) }
        }
        // A connection request or acceptance: Connections reads its lists
        // again, even when the socket missed the notice. New mail: the Mail
        // tab's badge reads its count again.
        if ScreenStoreLive.isConnectionNotice(type) || MailBadgeStore.isMailNotice(type)
            || ToPayCountStore.isMoneyNotice(type) {
            await MainActor.run { ScreenStoreLive.pushArrived(type: type) }
        }
        // "<name> added a Moment" while the app is open: the Moments tab's dot reads again. With
        // Moments off for this account there is nothing to open: no banner.
        // "Your Moment didn't finish posting" with the app open: the map already shows the ring and its
        // "Try again", so no banner.
        if type == MomentsUploadReminder.type { return [] }
        if type == "moment_new" {
            let isOn = await MainActor.run { MomentsFlags.shared.moments }
            guard isOn else { return [] }
            Task { @MainActor in await MomentsTabDot.shared.reread() }
        }
        // First-launch scope: a push for a feature hidden for the first
        // launch shows no banner while the app is open (its tap would land nowhere).
        let link = HomeTaskNotificationRoute.pushPath(userInfo)
            ?? (userInfo["link"] as? String)
            ?? (userInfo["deepLink"] as? String)
        let launchAvailable = await MainActor.run {
            DeepLinkRouter.shared.isLaunchAvailable(notificationType: type, link: link)
        }
        if !launchAvailable { return [] }
        return [.banner, .list, .sound, .badge]
    }

    @MainActor
    private static func permitsNotification(type: String?, recipient: String?, allowSignedOut: Bool) -> Bool {
        guard type == "chat_message" || type == "business_message" || recipient != nil else { return true }
        guard let recipient, let recipientID = UUID(uuidString: recipient) else { return false }
        guard case let .signedIn(user) = AuthManager.shared.state else { return allowSignedOut }
        return UUID(uuidString: user.id) == recipientID
    }

    private struct ReminderPayload {
        let category: String
        let recipient: String?
        let date: String?
        let homeId: String?
        let taskId: String?
        let taskPath: String?
    }

    @MainActor
    private func handleBackgroundReminder(_ action: String, payload: ReminderPayload) async {
        let auth = AuthManager.shared
        if auth.state == .unknown { await auth.restoreSession() }
        guard let recipient = payload.recipient, case let .signedIn(user) = auth.state, user.id == recipient else { return }
        AppLockManager.shared.configure(userID: user.id)
        guard !AppLockManager.shared.isLocked else { return }
        let scope = HomeClaimSessionScope(api: .shared)
        guard scope.isCurrent else { return }
        if action == "BINS_OUT" {
            guard payload.category == "PICKUP_REMINDER", let date = payload.date,
                  date.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil else { return }
            await PilotEvents.shared.send(
                .reminderAction,
                meta: ["kind": "pickup", "action": "bins_out", "date": date],
                scope: scope
            )
        } else {
            guard ["TASK_REMINDER", "TASK_REMINDER_DONE_ONLY"].contains(payload.category ?? ""),
                  let homeId = payload.homeId, let taskId = payload.taskId,
                  payload.taskPath != nil else { return }
            do {
                let dispatchGuard: @MainActor @Sendable () throws -> Void = {
                    try scope.requireCurrent()
                    guard !AppLockManager.shared.isLocked else { throw CancellationError() }
                }
                _ = try await HomeTaskAccess(homeId: homeId, dispatchGuard: dispatchGuard)
                    .complete(taskId: taskId, status: "done", beforeDispatch: dispatchGuard)
                guard scope.isCurrent else { return }
                await PilotEvents.shared.send(.reminderAction, meta: ["kind": "task", "action": "done"], scope: scope)
            } catch {
                // Keep the original task and notification usable after denial
                // or an uncertain response; never claim a local completion.
            }
        }
    }

    /// Handle taps on notifications — route to the relevant deep link.
    nonisolated func userNotificationCenter(
        _: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        // The backend attaches the destination under `link` (the unified
        // notification payload key — see backend pushService); older Expo
        // payloads used `deepLink`. Read both so a tap routes regardless of
        // which key the sender used. Only the resolved `String` is captured
        // across the actor hop, so we never smuggle the non-Sendable
        // `UNNotification` onto the main actor.
        let userInfo = response.notification.request.content.userInfo
        let action = response.actionIdentifier
        let category = response.notification.request.content.categoryIdentifier
        let type = userInfo["type"] as? String
        let recipient = userInfo["recipient_user_id"] as? String
        let date = userInfo["pickupDate"] as? String ?? userInfo["date"] as? String
        let taskPath = HomeTaskNotificationRoute.pushPath(userInfo)
        let homeId = userInfo["homeId"] as? String ?? userInfo["home_id"] as? String
        let taskId = userInfo["taskId"] as? String ?? userInfo["task_id"] as? String
        // A brief or nudge opens the assistant at its message (AI assistant phase 2); a brief linked to Today, Today.
        let assistantPath = DeepLinkRouter.assistantPath(
            type: type,
            notificationId: userInfo["notificationId"] as? String ?? userInfo["notification_id"] as? String,
            conversationId: userInfo["conversation_id"] as? String,
            link: userInfo["link"] as? String
        )
        let deepLink = assistantPath
            ?? HomeTaskNotificationRoute.pushPath(userInfo)
            ?? DeepLinkRouter.notificationPath(
                type: userInfo["type"] as? String,
                link: userInfo["link"] as? String,
                opens: userInfo["opens"] as? String
            )
            ?? (userInfo["deepLink"] as? String)
            // Briefing / monthly-receipt pushes carry no `link` — compose one
            // from `type` + `briefingKind` + `briefingDeliveryId`.
            ?? DeepLinkRouter.pushFallbackPath(userInfo: userInfo)
        let planPayload = PlanPushPayload(category: category, userInfo: userInfo)
        let assistantPayload = AssistantPushPayload(userInfo: userInfo, requestIdentifier: response.notification.request.identifier)
        let reminder = ReminderPayload(
            category: category,
            recipient: recipient,
            date: date,
            homeId: homeId,
            taskId: taskId,
            taskPath: taskPath
        )
        logger.info("Notification tapped")
        // Route and complete on the main actor. The async delegate variant
        // completed on a background executor, and UIKit's state-restoration
        // snapshot taken on completion asserts main-thread — a background
        // (HOME) banner tap crashed the app with SIGABRT (2026-09-22).
        Task { @MainActor in
            defer { completionHandler() }
            // The assistant's buttons check the account themselves, and say so when they can't run.
            if AssistantPushActions.all.contains(action) {
                await AssistantPushActions.handle(action: action, payload: assistantPayload)
                return
            }
            // A queued push can arrive after this device changes accounts.
            // Chat pushes must be bound, including when sign-in is deferred.
            guard Self.permitsNotification(type: type, recipient: recipient, allowSignedOut: true) else { return }
            // Opened while the app was in the background (willPresent never
            // ran): a connection request or acceptance marks Connections first.
            if case .signedIn = AuthManager.shared.state {
                ScreenStoreLive.pushArrived(type: type)
            }
            if action == UNNotificationDismissActionIdentifier { return }
            if action == "TASK_NOT_NOW" {
                guard category == "TASK_REMINDER", let recipient, UUID(uuidString: recipient) != nil,
                      let taskPath else { return }
                PilotEvents.shared.notificationOpened(type: type)
                DeepLinkRouter.shared.handle(path: taskPath + "?edit=due_date", expectedUserID: recipient)
                PilotEvents.shared.reminderOpened(recipient: recipient, meta: ["kind": "task", "action": "not_now"])
                return
            }
            if action == "BINS_OUT" || action == "TASK_DONE" {
                await handleBackgroundReminder(action, payload: reminder)
                return
            }
            if PlanPushActions.all.contains(action) {
                await PlanPushActions.handle(action: action, payload: planPayload)
                return
            }
            guard action == UNNotificationDefaultActionIdentifier else { return }
            PilotEvents.shared.notificationOpened(type: type)
            // Only for the account it was sent to; signed out, it waits for that sign-in.
            if let assistantPath, let recipient, UUID(uuidString: recipient) != nil {
                DeepLinkRouter.shared.handle(path: assistantPath, expectedUserID: recipient)
                return
            }
            if let deepLink, !deepLink.isEmpty {
                // `link` is a path like `/chat/42`; handle(path:) normalises it
                // to the pantopus:// scheme, matching the Android dispatcher.
                if let recipient {
                    DeepLinkRouter.shared.handle(path: deepLink, expectedUserID: recipient)
                } else {
                    DeepLinkRouter.shared.handle(path: deepLink)
                }
            }
        }
    }
}
