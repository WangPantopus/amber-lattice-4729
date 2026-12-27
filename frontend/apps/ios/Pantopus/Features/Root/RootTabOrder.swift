//
//  RootTabOrder.swift
//  Pantopus
//
//  Which of Place and Today is the bar's first tab, and the tab the app opens
//  on (founder decision 2026-11-21). A person with a Home gets Today first:
//  it is the screen they come back to each day. Until they have one, Place is
//  first, because Place is where a home is added and verified.
//
//  "Has a Home" is the Home Place lands on and Today follows
//  (`MyHomesResponse.defaultHomeId`): a saved address, a claim still in
//  review or entries that all wait on verification keep Place first.
//
//  The answer is kept on this phone per account each time the home list is
//  read, and the bar reads it once, when the signed-in tabs are made. So the
//  bar is drawn in its order from the first frame, with no request, and never
//  moves while the app is in use: a home set up now shows Today first the
//  next time the app opens. For an account new to this phone the tabs wait for
//  the list's first answer (at most `orderWait`), so its first look is
//  the same as every later one.
//
//  Pulse goes first instead (founder decision 2026-11-30) for an account with
//  no Home while "Pulse, reinvented" is on for it, as this phone last read
//  both: a newcomer lands on the living map and its list, and Place asks for
//  the home when it pays off. An address typed at the signed-out front door
//  that is still waiting to be saved keeps Place first, where it is offered.
//  Sign-up keeps "no Home" for the new account at once, and its first launch
//  waits for the switch's first answer (at most `orderWait`) before the tabs
//  are made, so a newcomer's very first launch already opens on Pulse.
//

import Foundation

@MainActor
enum RootTabOrder {
    /// Today is the first tab for `account`, as its last home list on this phone says.
    static func todayFirst(account: String?, defaults: UserDefaults = .standard) -> Bool {
        guard let account else { return false }
        return defaults.bool(forKey: key(account))
    }

    /// The signed-in account's order, for the tabs being made now. The UI test
    /// journeys run on the stubbed server, share one install and expect Place
    /// at launch: they keep Place first.
    static func todayFirstForSignedInAccount() -> Bool {
        guard ProcessInfo.processInfo.environment["UI_TESTS_STUB_API"] != "1" else { return false }
        return todayFirst(account: signedInAccount)
    }

    /// The signed-in account has no Home, as its last home list on this phone (or its sign-up) says; false when this
    /// phone doesn't know yet.
    static func knownNoHome(defaults: UserDefaults = .standard) -> Bool {
        guard let account = signedInAccount, defaults.object(forKey: key(account)) != nil else { return false }
        return !defaults.bool(forKey: key(account))
    }

    /// The signed-in account has a Home, as its last home list on this phone says.
    static func knownHome(defaults: UserDefaults = .standard) -> Bool {
        signedInAccount.map { defaults.bool(forKey: key($0)) } ?? false
    }

    /// Pulse is the first tab for `account`: no Home and the switch on, as this phone last read them, and no address
    /// from the front door waiting to be saved.
    static func pulseFirst(account: String?, defaults: UserDefaults = .standard) -> Bool {
        guard let account, defaults.object(forKey: key(account)) != nil, !defaults.bool(forKey: key(account)),
              PulseReinventedFlags.kept(account: account, defaults: defaults) == true else { return false }
        return PlacePendingStore.read(defaults: defaults) == nil
    }

    /// The signed-in account's Pulse-first answer, for the tabs being made now (never in the UI test journeys).
    static func pulseFirstForSignedInAccount() -> Bool {
        guard ProcessInfo.processInfo.environment["UI_TESTS_STUB_API"] != "1" else { return false }
        return pulseFirst(account: signedInAccount)
    }

    /// A new account has no Home: kept at sign-up, so its first launch already knows.
    static func noteNewAccount(_ account: String, defaults: UserDefaults = .standard) {
        defaults.set(false, forKey: key(account))
    }

    /// How long an account's first launch on this phone waits for what the order needs before the tabs are made.
    nonisolated static let orderWait: Duration = .seconds(2)

    /// This phone can't tell the signed-in account's order yet: it has never read its homes, or it knows there is no
    /// Home but has never read the switch. The tabs wait for the first answers, so they are made in the right order.
    static func waitsForOrder(defaults: UserDefaults = .standard) -> Bool {
        guard ProcessInfo.processInfo.environment["UI_TESTS_STUB_API"] != "1", let account = signedInAccount else { return false }
        guard defaults.object(forKey: key(account)) != nil else { return true }
        return !defaults.bool(forKey: key(account)) && PulseReinventedFlags.kept(account: account, defaults: defaults) == nil
    }

    /// Reads what the order needs, the homes and the switch at once: with a Home the switch doesn't matter.
    static func readOrder(account: String) async {
        let pulse = Task { @MainActor in await PulseReinventedFlags.shared.refresh(account: account) }
        if UserDefaults.standard.object(forKey: key(account)) == nil { _ = try? await HomesStoreReads.myHomes() }
        if !knownHome() { await pulse.value }
    }

    /// The home list was read for the signed-in account: its answer is kept for the next launch.
    static func note(_ homes: MyHomesResponse, defaults: UserDefaults = .standard) {
        guard let account = signedInAccount else { return }
        let hasHome = homes.defaultHomeId != nil
        // Kept even when it is "no Home", the default: Pulse first needs to know it (`pulseFirst`).
        guard defaults.object(forKey: key(account)) == nil || defaults.bool(forKey: key(account)) != hasHome else { return }
        defaults.set(hasHome, forKey: key(account))
    }

    private static var signedInAccount: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    private static func key(_ account: String) -> String {
        "pantopus.tabs.todayFirst.\(account)"
    }
}
