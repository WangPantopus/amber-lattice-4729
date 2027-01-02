//
//  PantopusApp.swift
//  Pantopus
//
//  App entry point. Boots the environment, auth, and root view.
//

import Foundation
import StripePaymentSheet
import SwiftUI

@main
struct PantopusApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    // App-wide singletons — injected via environment.
    @State private var environment = AppEnvironment.current
    @State private var authManager = Self.bootAuthManager()
    @State private var apiClient = APIClient.shared
    @State private var socketClient = SocketClient.shared
    @State private var appLock = AppLockManager.shared
    @State private var capturePrivacy = CapturePrivacyManager.shared

    var body: some Scene {
        WindowGroup {
            // Every window is this same root: the first one, and on an iPad any other the person opens (a chat, a
            // post or a plan in a window of its own, `AppWindowLink`), so every screen works in every window.
            RootView()
            #if DEBUG
                // `PANTOPUS_DESIGNED=<number>` opens one designed screen, with made-up content.
                .opensDesignedScreen()
            #endif
                // A tap outside the text being typed closes the keyboard, on every screen.
                .dismissesKeyboardOnTapOutside()
                // A window opened for a chat, a post or a plan goes straight to it.
                .opensWindowLink()
                .modifier(ForgetsUnfinishedTask())
                // Each window knows its own scene, and which window the person is using (`AppScenes`).
                .carriesAppScene()
                .environment(environment)
                .environment(authManager)
                .environment(apiClient)
                .environment(socketClient)
                .environment(appLock)
                .task {
                    // Once for the app, not once per window.
                    guard AppLaunchOnce.claim() else { return }
                    // In a task of its own: this window's ends with the window, and the others need the session too.
                    Task {
                        #if DEBUG
                        if !ProcessInfo.processInfo.isUITestSeededAuthSession {
                            await authManager.restoreSession()
                        }
                        #else
                        await authManager.restoreSession()
                        #endif
                        PilotEvents.shared.authChanged()
                        if scenePhase == .active {
                            PilotEvents.shared.enterForeground()
                            takeNightReadingIfDue()
                        }
                        #if DEBUG
                        if UITestArrivalFixture.enabled,
                           let link = ProcessInfo.processInfo.environment["UI_TESTS_ENTRY_LINK"] {
                            DeepLinkRouter.shared.handle(path: link)
                        }
                        #endif
                    }
                }
                // Universal links (`https://pantopus.com/…`) and custom-scheme
                // URLs (`pantopus://…`). Both funnel into the same router the
                // notification-tap path uses; `RootTabView` observes
                // `DeepLinkRouter.shared.pending` and dispatches to the right
                // tab/stack, so cold-start links resolve once the root appears.
                .onOpenURL { url in
                    guard !StripeAPI.handleURLCallback(with: url) else { return }
                    guard !AuthManager.isOAuthCallback(url) else { return }
                    // The share extension bringing the app forward with what was shared to it.
                    guard !ShareInCoordinator.shared.take(url) else { return }
                    // SwiftUI also delivers HTTPS universal links through this entry point.
                    guard !ProfileWebLink.openIfNeeded(url) else { return }
                    guard !WebLinkFallback.openIfNeeded(url) else { return }
                    DeepLinkRouter.shared.handle(url: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL {
                        guard !AuthManager.isOAuthCallback(url) else { return }
                        guard !ProfileWebLink.openIfNeeded(url) else { return }
                        guard !WebLinkFallback.openIfNeeded(url) else { return }
                        DeepLinkRouter.shared.handle(url: url)
                    }
                }
                // The network is back: reconnect now rather than at the end of
                // a long backoff, so open threads catch up at once.
                .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
                    if online {
                        SocketClient.shared.reconnectNowIfWaiting()
                        CallCenter.shared.networkChanged()
                        AINotice.shared.settle()
                    }
                }
                // From Wi-Fi to cellular, or back: the open connection went with the old network.
                .onChange(of: NetworkMonitor.shared.networkChanges) {
                    SocketClient.shared.reconnectOnNewNetwork()
                    CallCenter.shared.networkChanged()
                }
                // A link from outside (a URL, a universal link, a push) goes to a window that is already open; it
                // never makes a new one.
                .handlesExternalEvents(preferring: ["*"], allowing: ["*"])
        }
        // The app's own coming and going: once for the app, whatever its number of windows. `scenePhase` read here is
        // the app's (active while any window is), so with one window this is exactly that window's phase.
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                PilotEvents.shared.enterForeground()
                ChatOutbox.shared.enteredForeground()
                AINotice.shared.cameToFront()
                capturePrivacy.coversAppSwitcher = false
                appLock.appDidBecomeActive()
                Task { await appLock.unlockIfNeeded(automatic: true) }
                // Proactive DPoP refresh when < 120 s of access-token
                // life remain, so the first request after a long
                // background never pays the 401 + replay tax
                // (CONTRACT "Client behaviour"), then reconnect the
                // realtime socket with the fresh token.
                let resumeGeneration = SocketClient.shared.beginForegroundResume()
                Task {
                    await authManager.refreshIfExpiringSoon()
                    let token: String? = if case .signedIn = authManager.state {
                        authManager.accessToken
                    } else {
                        nil
                    }
                    SocketClient.shared.completeForegroundResume(generation: resumeGeneration, token: token)
                    takeNightReadingIfDue()
                }
            case .inactive:
                // Transient interruption — Control Centre, the
                // notification shade, an incoming call, or the
                // LocalAuthentication prompt itself. Raise the
                // app-switcher cover (it has to be up before iOS takes
                // its snapshot) but do NOT arm the lock: that is
                // `.background` only, mirroring Android's
                // `MainActivity.onStop()`. Our own prompt's screen has
                // its cover already, and says what the prompt is for.
                capturePrivacy.coversAppSwitcher = !appLock.isPrompting
            case .background:
                PilotEvents.shared.enterBackground()
                SocketClient.shared.enterBackground()
                ChatOutbox.shared.enteredBackground()
                AINotice.shared.leftTheFront()
                capturePrivacy.coversAppSwitcher = true
                appLock.appDidEnterBackground()
            @unknown default:
                capturePrivacy.coversAppSwitcher = true
            }
        }
        // An iPad keyboard's ⌘1–⌘9 tabs, ⌘F search and ⌘N new post, in the menu bar and the list held ⌘ shows; each
        // does what the window in use offers (`AppKeyboardShortcuts`). No change on a phone without a keyboard.
        .commands { AppCommands() }
    }

    /// "We'll check once more on another night, when you open Pantopus at home" (VERIFY2): nothing happens unless a
    /// reading is waiting, it is night at the home and location is already allowed.
    private func takeNightReadingIfDue() {
        guard case let .signedIn(user) = authManager.state else { return }
        Task { await LocationRecheck.runAtNight(userId: user.id) }
    }

    /// Pick the AuthManager for this launch. Under `UI_TESTS_SIGNED_IN=1`
    /// we boot into an in-memory signed-in session so UI tests can exercise
    /// the root tab view without a real backend.
    private static func bootAuthManager() -> AuthManager {
        #if DEBUG
        if UITestArrivalFixture.enabled { return UITestArrivalFixture.makeAuthManager() }
        if ProcessInfo.processInfo.isUITestSignedInSession {
            return AuthManager.previewSignedIn
        }
        if ProcessInfo.processInfo.isUITestSignedOutSession {
            return AuthManager.previewSignedOut
        }
        #endif
        return AuthManager.shared
    }
}

/// The app's start-up work (restoring the session) runs once, in the first window that appears; a second window on an
/// iPad shares the session the first restored.
@MainActor
private enum AppLaunchOnce {
    private static var claimed = false

    static func claim() -> Bool {
        guard !claimed else { return false }
        claimed = true
        return true
    }
}

/// What follows a sign-in happens once for each session, however many windows hear of it: the first to ask does it.
@MainActor
private enum SignInOnce {
    private static var claimed: Int?

    /// `session` is its number (`AuthManager.requestSessionGeneration`), so one that ended while no window was up leaves
    /// nothing taken for the next.
    static func claim(_ session: Int) -> Bool {
        guard claimed != session else { return false }
        claimed = session
        return true
    }
}

#if DEBUG
private extension ProcessInfo {
    /// True when the process was launched by a UI test that wants a
    /// seeded signed-in session.
    var isUITestSignedInSession: Bool {
        environment["UI_TESTS_SIGNED_IN"] == "1"
    }

    var isUITestSignedOutSession: Bool {
        environment["UI_TESTS_SIGNED_OUT"] == "1"
    }

    var isUITestSeededAuthSession: Bool {
        isUITestSignedInSession || isUITestSignedOutSession
    }
}
#endif

/// Top-level router — shows auth or main content based on session state.
struct RootView: View {
    @Environment(AuthManager.self) private var auth
    @Environment(AppLockManager.self) private var appLock
    @State private var capturePrivacy = CapturePrivacyManager.shared
    @State private var showsSessionLogin = false
    /// Cards and item screens match their zoom here while the system tab bar
    /// is up; the drawn tabs each set their own (`RootTabHostedRoot`).
    @Namespace private var itemZoom

    var body: some View {
        ZStack {
            Group {
                switch auth.state {
                case .unknown:
                    SplashView()
                case .signedOut:
                    // A readable column on a wide screen, like the tabs (the
                    // sign-in form sets its own, inside its navigation stack).
                    if showsSessionLogin || auth.sessionEndReason != nil {
                        // A detail sheet may still be dismissing after a 401.
                        // Render sign-in here instead of presenting another
                        // cover during that transition.
                        LoginView()
                    } else {
                        PlaceLaunchHost()
                            .readableColumn()
                    }
                case let .resumable(hint):
                    // L2 "Continue as X": tokens survived a reinstall (or
                    // the account went dormant) — one presence gesture via
                    // `auth.resume()` before the session is live again.
                    ContinueAsView(hint: hint, sessionEndReason: auth.sessionEndReason)
                        .readableColumn()
                        .id(hint.userId)
                case let .signedIn(user):
                    // One person's tabs are never the next one's: a window that is away may not draw the moment between.
                    RootTabsWhenOrdered()
                        .id(user.id)
                }
            }
            // While covered the subtree takes no touches and drops out of the
            // accessibility tree, so VoiceOver can't read private content the
            // lock overlay is hiding (Android mirrors this with
            // `Modifier.clearAndSetSemantics`).
            .allowsHitTesting(!isAppLocked)
            .accessibilityHidden(isAppLocked)
        }
        // The iPad window buttons stay clear of every screen's top-left control (`WindowControlsClearance`).
        .background(WindowControlsClearanceInstaller().frame(width: 0, height: 0).accessibilityHidden(true))
        .animation(.easeInOut(duration: 0.25), value: auth.state)
        .transition(.opacity)
        .environment(\.itemZoomNamespace, itemZoom)
        // The seal is hosted in its own window rather than in the ZStack above:
        // a `.sheet` / `.fullScreenCover` is presented by UIKit outside this
        // view tree and would otherwise stay visible and interactive while
        // locked. Android mirrors this with a Dialog-window overlay.
        // Captured by value: the seal outlives a body pass, and reading an
        // `@Environment` value after the view is torn down is undefined.
        .appLockSeal(isLocked: isAppLocked, manager: appLock) { [appLock = appLock, auth = auth] in
            appLock.clearTransientState()
            await auth.signOut()
        }
        .onChange(of: privacyCoverEnabled, initial: true) { _, enabled in
            capturePrivacy.coversWholeApp = enabled
        }
        // One-time "What should we call you?" for an account with no name.
        .namePrompt(userId: signedInUserId)
        .onAppear {
            syncAppLock()
            installStepUpPrompt()
            AINotice.shared.ask = { await AINoticePrompter.shared.ask(why: $0) }
            AINotice.shared.bringHere = { AINoticePrompter.shared.comeToWindowInUse() }
        }
        .task(id: signedInUserId) { AINotice.shared.settle() }
        .onChange(of: auth.state) { previous, new in
            PilotEvents.shared.authChanged()
            syncAppLock()
            if case .signedOut = new, auth.sessionEndReason != nil {
                // Dismissing the reason banner must not dismiss the form.
                showsSessionLogin = true
            }
            // Workstream 1.4 — one-shot replay of a deferred content deep
            // link into DeepLinkRouter so RootTabView / tab roots navigate.
            if becameSignedIn(from: previous, to: new) {
                showsSessionLogin = false
                DeepLinkRouter.shared.acknowledgeLoginPresentation()
                // The first screen's "paste the link you opened before installing" is over once someone is in.
                InstallLinkPaste.retire()
                // Signing in or up (not a session restored at launch) may also open a plan invitation.
                let freshSignIn = if case .signedOut = previous { true } else { false }
                // Once for the app: with a window more, the second one would open an invitation over the first one's link.
                guard SignInOnce.claim(auth.requestSessionGeneration) else { return }
                Task { @MainActor in
                    replayDeferredDeepLinkIfNeeded(freshSignIn: freshSignIn)
                }
            }
        }
    }

    /// The signed-in account's id — gates the one-time name sheet.
    private var signedInUserId: String? {
        if case let .signedIn(user) = auth.state { return user.id }
        return nil
    }

    /// Signed-in *and* locked — the only state that raises `AppLockOverlay`.
    private var isAppLocked: Bool {
        guard case .signedIn = auth.state else { return false }
        return appLock.isLocked
    }

    /// The whole-app cover is a privacy feature, so it is scoped to the users
    /// who asked for one: signed in with app lock turned on. Covering the auth
    /// screens, or a signed-in user who never opted in, hides nothing private
    /// and blinks a full-screen panel on every Control Centre pull (private
    /// screens ask for the cover themselves: `hiddenInAppSwitcher()`). Android
    /// holds `FLAG_SECURE` under exactly this condition — see
    /// `SecureWindowController.setPrivacyHold`.
    private var privacyCoverEnabled: Bool {
        guard case .signedIn = auth.state else { return false }
        return appLock.preferenceEnabled
    }

    private func syncAppLock() {
        switch auth.state {
        case let .signedIn(user):
            appLock.configure(userID: user.id)
        case .unknown:
            break
        case .signedOut, .resumable:
            appLock.configure(userID: nil)
        }
    }

    /// Wire the password half of step-up into the auth layer. Until this
    /// runs, `AuthManager.stepUp` can only use the biometry-bound device key
    /// and a 403 `STEP_UP_REQUIRED` surfaces as `.forbidden`.
    private func installStepUpPrompt() {
        guard auth.stepUpPasswordPrompt == nil else { return }
        auth.stepUpPasswordPrompt = { purpose in
            await StepUpPasswordPrompter.shared.ask(purpose: purpose)
        }
    }

    private func becameSignedIn(from previous: AuthManager.State, to new: AuthManager.State) -> Bool {
        guard case .signedIn = new else { return false }
        if case .signedIn = previous { return false }
        return true
    }

    private func replayDeferredDeepLinkIfNeeded(freshSignIn: Bool = false) {
        guard case let .signedIn(user) = auth.state,
              DeepLinkRouter.shared.activeContentArrival == nil else { return }
        guard let path = PendingDeepLinkStore.take(userID: user.id) else {
            if freshSignIn { Task { await openUnopenedInvitation() } }
            return
        }
        DeepLinkRouter.shared.handle(path: path)
    }

    /// Someone invited to a household by email before they had an account, who just signed up (or signed in) with
    /// that address instead of tapping the email's button: the invitation opens, once (home.js
    /// `GET /api/homes/invitations/next`). Otherwise a plan invitation may.
    private func openUnopenedInvitation() async {
        if let next: HomeNextInviteResponse = try? await APIClient.shared.request(TokenAcceptEndpoints.nextHomeInvite()),
           let token = next.token, token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
           DeepLinkRouter.shared.activeContentArrival == nil {
            DeepLinkRouter.shared.handle(path: "/invite/\(token)")
            return
        }
        await openUnopenedPlanInvite()
    }

    /// Someone invited to a plan by email who just signed up (or signed in) with that address, without the
    /// email's link surviving the App Store: the plan opens, once (planInvites.js `GET /api/plans/invites/next`).
    private func openUnopenedPlanInvite() async {
        guard let next: PlanNextInviteResponse = try? await APIClient.shared.request(PlansEndpoints.nextInvite()),
              let planId = next.planId,
              DeepLinkRouter.shared.activeContentArrival == nil else { return }
        DeepLinkRouter.shared.handle(path: "/plans/\(planId)")
    }
}

/// The signed-in tabs, made once their order is known (founder, 2026-11-30). An account this phone doesn't know yet
/// (right after signing up, or signing in here for the first time) shows the splash until its homes and its "Pulse,
/// reinvented" switch have answered, at most `RootTabOrder.orderWait`, so the bar is made in its order from the start
/// and never moves. Every other launch makes the tabs at once.
private struct RootTabsWhenOrdered: View {
    @Environment(AuthManager.self) private var auth
    @State private var waiting = RootTabOrder.waitsForOrder()

    var body: some View {
        if waiting {
            SplashView().task {
                if case let .signedIn(user) = auth.state {
                    // Whichever comes first, the answer or the wait, ends the splash. The check runs on in its own
                    // task and keeps its answer for later (a task group would wait for it too, up to the network's
                    // timeouts).
                    let account = user.id
                    let (first, done) = AsyncStream<Void>.makeStream()
                    Task { @MainActor in
                        await RootTabOrder.readOrder(account: account)
                        done.yield()
                    }
                    let deadline = Task {
                        try? await Task.sleep(for: RootTabOrder.orderWait)
                        done.yield()
                    }
                    for await _ in first {
                        break
                    }
                    deadline.cancel()
                    done.finish()
                }
                waiting = false
            }
        } else {
            RootTabView()
        }
    }
}

/// Launch-time splash while we hydrate the session from the keychain.
/// Mirrors `LaunchScreen.storyboard` seamlessly: centered white waving octopus
/// on Pantopus Red (light mode) or pure black (dark mode), with no text or spinner.
private struct SplashView: View {
    var body: some View {
        ZStack {
            Color("LaunchBackground", bundle: Theme.bundle)
                .ignoresSafeArea()
            Image("PantopusLaunch", bundle: Theme.bundle)
                .resizable()
                .scaledToFit()
                .accessibilityHidden(true)
                .centeredClearOfFold()
                .ignoresSafeArea()
        }
        .accessibilityElement()
        .accessibilityLabel("Loading Pantopus")
    }
}

#Preview("Signed in") {
    RootView()
        .environment(AppEnvironment.current)
        .environment(AuthManager.previewSignedIn)
        .environment(APIClient.shared)
        .environment(SocketClient.shared)
        // RootView reads `@Environment(AppLockManager.self)`; without this the
        // preview traps at runtime.
        .environment(AppLockManager.shared)
}
